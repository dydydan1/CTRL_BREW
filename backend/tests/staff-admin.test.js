import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
const STAFF_PASSWORD = 'maayos-na-password-1';
let passwordHash;

async function addUser(role, email) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({ role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date() });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  return id;
}
const login = (email, password = PASSWORD) => request(app).post('/api/v1/auth/login').send({ email, password });
async function loginAs(role) {
  const email = `${role}@example.com`;
  const id = await addUser(role, email);
  return { id, headers: { Authorization: `Bearer ${(await login(email)).body.data.accessToken}` } };
}
async function clean() {
  await db('audit_logs').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => { await clean(); await db.destroy(); });

const post = (owner, path, body = {}) => request(app).post(`/api/v1/owner/staff${path}`).set(owner.headers).send(body);
const create = (owner, email = 'barista@example.com') => post(owner, '', { fullName: 'Ben Barista', email, password: STAFF_PASSWORD });

describe('who may manage staff', () => {
  it('is the owner only', async () => {
    expect((await request(app).get('/api/v1/owner/staff')).status).toBe(401);
    expect((await request(app).get('/api/v1/owner/staff').set((await loginAs('customer')).headers)).status).toBe(403);
    expect((await request(app).get('/api/v1/owner/staff').set((await loginAs('staff')).headers)).status).toBe(403);
    expect((await request(app).get('/api/v1/owner/staff').set((await loginAs('owner')).headers)).status).toBe(200);
  });
});

describe('creating staff', () => {
  it('makes a verified staff account that can sign in and use the queue, and is audited', async () => {
    const owner = await loginAs('owner');
    const res = await create(owner);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ fullName: 'Ben Barista', email: 'barista@example.com', status: 'active' });
    expect(JSON.stringify(res.body)).not.toMatch(/hash|password/i);
    const session = await login('barista@example.com', STAFF_PASSWORD);
    expect(session.status).toBe(200);
    expect(session.body.data.user.role).toBe('staff');
    const queue = await request(app).get('/api/v1/queue/orders').set('Authorization', `Bearer ${session.body.data.accessToken}`);
    expect(queue.status).toBe(200);
    expect(await db('audit_logs').where({ action: 'staff.create' })).toHaveLength(1);
  });

  it('refuses a short password, a used email and unknown fields', async () => {
    const owner = await loginAs('owner');
    expect((await post(owner, '', { fullName: 'Ben', email: 'b@example.com', password: 'short' })).status).toBe(400);
    expect((await post(owner, '', { fullName: 'Ben', email: 'b@example.com', password: STAFF_PASSWORD, roleId: 1 })).status).toBe(400);
    expect((await create(owner, 'owner@example.com')).status).toBe(409);
    expect((await create(owner)).status).toBe(201);
    expect((await create(owner)).status).toBe(409);
  });
});

describe('looking after staff', () => {
  it('lists and gets only staff accounts, never owners or customers', async () => {
    const owner = await loginAs('owner');
    const customerId = await addUser('customer', 'c@example.com');
    const staffId = (await create(owner)).body.data.id;
    const list = await request(app).get('/api/v1/owner/staff').set(owner.headers);
    expect(list.body.data.items.map((s) => s.id)).toEqual([staffId]);
    expect((await request(app).get(`/api/v1/owner/staff/${customerId}`).set(owner.headers)).status).toBe(404);
    expect((await request(app).get(`/api/v1/owner/staff/${owner.id}`).set(owner.headers)).status).toBe(404);
    expect((await post(owner, `/${customerId}/deactivate`, { reason: 'x' })).status).toBe(404);
    expect((await request(app).get('/api/v1/owner/staff?search=barista&status=active').set(owner.headers)).body.data.total).toBe(1);
  });

  it('deactivating ends sessions and blocks sign-in until reactivated', async () => {
    const owner = await loginAs('owner');
    const id = (await create(owner)).body.data.id;
    const before = await login('barista@example.com', STAFF_PASSWORD);
    expect((await post(owner, `/${id}/deactivate`, {})).status).toBe(400); // a reason is needed
    const res = await post(owner, `/${id}/deactivate`, { reason: 'Left the shop' });
    expect(res.body.data.status).toBe('deactivated');
    expect((await request(app).get('/api/v1/queue/orders').set('Authorization', `Bearer ${before.body.data.accessToken}`)).status).toBeGreaterThanOrEqual(401);
    expect((await login('barista@example.com', STAFF_PASSWORD)).status).toBeGreaterThanOrEqual(400);
    expect((await post(owner, `/${id}/deactivate`, { reason: 'again' })).status).toBe(409);
    expect((await post(owner, `/${id}/reactivate`)).body.data.status).toBe('active');
    expect((await login('barista@example.com', STAFF_PASSWORD)).status).toBe(200);
    expect(await db('audit_logs').whereIn('action', ['staff.deactivate', 'staff.reactivate']).pluck('action')).toHaveLength(2);
  });

  it('a reset password works, the old one does not, and old sessions end', async () => {
    const owner = await loginAs('owner');
    const id = (await create(owner)).body.data.id;
    const old = await login('barista@example.com', STAFF_PASSWORD);
    expect((await post(owner, `/${id}/reset-password`, { newPassword: 'short' })).status).toBe(400);
    expect((await post(owner, `/${id}/reset-password`, { newPassword: 'bagong-password-99' })).status).toBe(200);
    expect((await login('barista@example.com', STAFF_PASSWORD)).status).toBe(401);
    expect((await login('barista@example.com', 'bagong-password-99')).status).toBe(200);
    const refresh = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: old.body.data.refreshToken });
    expect(refresh.status).toBeGreaterThanOrEqual(401);
    const audit = await db('audit_logs').where({ action: 'staff.password_reset' }).first();
    expect(JSON.stringify(audit)).not.toContain('bagong');
  });
});
