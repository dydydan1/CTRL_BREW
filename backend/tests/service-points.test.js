import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const email = `${role}@example.com`;
  await db('users').insert({ role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date() });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}
async function clean() {
  await db('audit_logs').del();
  await db('service_points').del();
  await db('refresh_tokens').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => { await clean(); await db.destroy(); });

const admin = (auth, method, path = '', body) => request(app)[method](`/api/v1/owner/service-points${path}`).set(auth).send(body);

describe('service points (QR destinations)', () => {
  it('owner creates a table with a random token that the public lookup accepts', async () => {
    const owner = await loginAs('owner');
    const created = await admin(owner, 'post', '', { kind: 'table', label: 'T1' });
    expect(created.status).toBe(201);
    expect(created.body.data.token).toMatch(/^[A-Za-z0-9_-]{22}$/);

    const found = await request(app).get(`/api/v1/service-points/${created.body.data.token}`);
    expect(found.status).toBe(200);
    expect(found.body.data).toEqual({ kind: 'table', label: 'T1' });
  });

  it('gives every point its own token', async () => {
    const owner = await loginAs('owner');
    const a = await admin(owner, 'post', '', { kind: 'table', label: 'T1' });
    const b = await admin(owner, 'post', '', { kind: 'table', label: 'T2' });
    expect(a.body.data.token).not.toBe(b.body.data.token);
  });

  it('hides a point once it is switched off', async () => {
    const owner = await loginAs('owner');
    const created = await admin(owner, 'post', '', { kind: 'counter', label: 'Counter' });
    await admin(owner, 'patch', `/${created.body.data.id}`, { isActive: false });
    const res = await request(app).get(`/api/v1/service-points/${created.body.data.token}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SERVICE_POINT_NOT_FOUND');
  });

  it('returns 404 for an unknown token', async () => {
    const res = await request(app).get('/api/v1/service-points/not-a-real-token-123');
    expect(res.status).toBe(404);
  });

  it('rejects an unknown kind', async () => {
    const owner = await loginAs('owner');
    const res = await admin(owner, 'post', '', { kind: 'bar', label: 'Bar' });
    expect(res.status).toBe(400);
  });

  it('keeps the owner-only list away from customers', async () => {
    const customer = await loginAs('customer');
    const res = await admin(customer, 'get');
    expect(res.status).toBe(403);
  });

  it('lists points for the owner and writes an audit row', async () => {
    const owner = await loginAs('owner');
    await admin(owner, 'post', '', { kind: 'table', label: 'T1' });
    const list = await admin(owner, 'get');
    expect(list.body.data).toHaveLength(1);
    const audit = await db('audit_logs').where({ action: 'service_point.create' }).first();
    expect(audit).toBeTruthy();
  });
});
