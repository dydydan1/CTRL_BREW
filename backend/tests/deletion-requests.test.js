import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const sent = [];
const app = createApp({ db, mailer: { async send(m) { sent.push(m); } } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function addUser(role, email) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id, full_name: `Juan ${role}`, email, mobile_number: role === 'customer' ? '09171234567' : null,
    password_hash: passwordHash, email_verified_at: new Date(), profile_photo_url: 'https://example.com/p.png',
  });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  return id;
}
async function loginAs(role, email = `${role}@example.com`) {
  const id = await addUser(role, email);
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, email, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}
async function clean() {
  await db('audit_logs').del();
  await db('push_tokens').del();
  await db('notifications').del();
  await db('notification_preferences').del();
  await db('refunds').del();
  await db('payments').del();
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('order_status_history').del();
  await db('order_item_options').del();
  await db('order_items').del();
  await db('orders').del();
  await db('rewards').del();
  await db('account_deletion_requests').del();
  await db('verification_codes').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(async () => { sent.length = 0; await clean(); });
afterAll(async () => { await clean(); await db.destroy(); });

const addOrder = (userId, status) => db('orders').insert({
  order_number: `T-${Math.random().toString(36).slice(2, 8)}`, user_id: userId, customer_name: 'Juan customer', order_type: 'takeout', status,
  subtotal_centavos: 10000, total_centavos: 10000, client_request_id: randomUUID(),
}).then(([id]) => id);
const requestDeletion = (customer) => request(app).post('/api/v1/users/me/deletion-request').set(customer.headers).send({ password: PASSWORD }).then((r) => {
  expect(r.status).toBeLessThan(300);
  return db('account_deletion_requests').where({ user_id: customer.id }).first('id');
});
const call = (owner, method, path, body) => request(app)[method](`/api/v1/owner/deletion-requests${path}`).set(owner.headers).send(body);

describe('deletion requests (owner)', () => {
  it('is the owner only', async () => {
    expect((await request(app).get('/api/v1/owner/deletion-requests')).status).toBe(401);
    const customer = await loginAs('customer');
    expect((await call(customer, 'get', '')).status).toBe(403);
    const staff = await loginAs('staff');
    expect((await call(staff, 'get', '')).status).toBe(403);
  });

  it('lists pending requests with the customer', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    const req = await requestDeletion(customer);
    const res = await call(owner, 'get', '?status=pending');
    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(1);
    expect(res.body.data.items[0]).toMatchObject({ id: req.id, status: 'pending', customer: { id: customer.id, email: customer.email } });
    expect((await call(owner, 'get', '?status=completed')).body.data.total).toBe(0);
    expect((await call(owner, 'get', '/999999')).status).toBe(404);
  });

  it('anonymises on approval and keeps order records', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    const orderId = await addOrder(customer.id, 'completed');
    await db('points_transactions').insert({ user_id: customer.id, order_id: orderId, type: 'earn', points: 5 });
    await db('push_tokens').insert({ user_id: customer.id, token: 'ExponentPushToken[abc]', platform: 'android', last_seen_at: new Date() });
    const req = await requestDeletion(customer);

    const res = await call(owner, 'post', `/${req.id}/approve`, { notes: 'ok' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'completed', notes: 'ok', customer: { fullName: 'Deleted customer', status: 'anonymised' } });

    const user = await db('users').where({ id: customer.id }).first();
    expect(user).toMatchObject({
      full_name: 'Deleted customer', email: `deleted-${customer.id}@deleted.invalid`, mobile_number: null, profile_photo_url: null, status: 'anonymised',
    });
    expect(await db('push_tokens').where({ user_id: customer.id })).toHaveLength(0);
    expect(await db('points_transactions').where({ user_id: customer.id })).toHaveLength(1);
    expect(await db('orders').where({ id: orderId }).first('customer_name', 'status', 'user_id')).toMatchObject({ customer_name: 'Deleted customer', status: 'completed', user_id: customer.id });
    const audit = await db('audit_logs').where({ action: 'customer.anonymise' }).first();
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit.metadata)).not.toContain(customer.email);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(customer.email);

    const login = await request(app).post('/api/v1/auth/login').send({ email: customer.email, password: PASSWORD });
    expect(login.status).toBe(401);
    expect((await call(owner, 'post', `/${req.id}/approve`)).status).toBe(409);
  });

  it('blocks approval while an order is in progress', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    await addOrder(customer.id, 'preparing');
    const req = await requestDeletion(customer);
    const res = await call(owner, 'post', `/${req.id}/approve`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DELETION_BLOCKED');
    expect((await db('users').where({ id: customer.id }).first('status')).status).toBe('deletion_requested');
  });

  it('restores the account when the owner rejects', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    const req = await requestDeletion(customer);
    const res = await call(owner, 'post', `/${req.id}/reject`, { notes: 'Please keep your points' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('rejected');
    expect((await db('users').where({ id: customer.id }).first('status')).status).toBe('active');
    const login = await request(app).post('/api/v1/auth/login').send({ email: customer.email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect((await call(owner, 'post', `/${req.id}/reject`)).status).toBe(409);
  });

  it('cannot process a request the customer cancelled', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    const req = await requestDeletion(customer);
    await request(app).post('/api/v1/auth/cancel-deletion').send({ email: customer.email, password: PASSWORD });
    expect((await call(owner, 'post', `/${req.id}/approve`)).status).toBe(409);
  });
});
