import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { notify } from '../src/modules/notifications/notifications.service.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role, email = `${role}@example.com`) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date(),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}

async function clean() {
  await db('notifications').del();
  await db('push_tokens').del();
  await db('notification_preferences').del();
  await db('refresh_tokens').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.destroy();
});

const make = (userId, extra = {}) => notify(db, {
  userId, category: 'orders', title: 'Order ready', body: 'Your order is ready.', data: { orderId: 1 }, dedupeKey: 'order:1:ready', ...extra,
});
const get = (path, headers) => request(app).get(`/api/v1/notifications${path}`).set(headers);

describe('notify()', () => {
  it('saves one record per customer and event, even if the event repeats', async () => {
    const customer = await loginAs('customer');
    expect((await make(customer.id)).created).toBe(true);
    expect((await make(customer.id)).created).toBe(false);
    expect(await db('notifications')).toHaveLength(1);
    const other = await loginAs('customer', 'other@example.com');
    expect((await make(other.id)).created).toBe(true);
  });

  it('keeps the record but marks the push skipped when the category is switched off', async () => {
    const customer = await loginAs('customer');
    await db('notification_preferences').insert({ user_id: customer.id, orders: false });
    await make(customer.id);
    await make(customer.id, { category: 'payments', dedupeKey: 'pay:1' });
    const rows = await db('notifications').orderBy('id');
    expect(rows.map((r) => [r.category, r.push_status])).toEqual([['orders', 'skipped'], ['payments', 'pending']]);
  });
});

describe('in-app notifications', () => {
  it('needs a customer login', async () => {
    expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
    expect((await get('', (await loginAs('staff')).headers)).status).toBe(403);
  });

  it('lists newest first with an unread count, and marks read', async () => {
    const customer = await loginAs('customer');
    await make(customer.id, { dedupeKey: 'a', title: 'First' });
    await make(customer.id, { dedupeKey: 'b', title: 'Second' });
    const list = await get('', customer.headers);
    expect(list.body.data.items.map((n) => n.title)).toEqual(['Second', 'First']);
    expect(list.body.data.unreadCount).toBe(2);
    expect(list.body.data.items[0]).toMatchObject({ category: 'orders', isRead: false, data: { orderId: 1 } });

    const id = list.body.data.items[0].id;
    const read = await request(app).post(`/api/v1/notifications/${id}/read`).set(customer.headers);
    expect(read.body.data.isRead).toBe(true);
    expect((await get('', customer.headers)).body.data.unreadCount).toBe(1);
    expect((await get('?unreadOnly=true', customer.headers)).body.data.items.map((n) => n.title)).toEqual(['First']);
    const all = await request(app).post('/api/v1/notifications/read-all').set(customer.headers);
    expect(all.body.data.updated).toBe(1);
    expect((await get('', customer.headers)).body.data.unreadCount).toBe(0);
  });

  it('pages the list', async () => {
    const customer = await loginAs('customer');
    for (let i = 0; i < 3; i += 1) await make(customer.id, { dedupeKey: `k${i}`, title: `N${i}` });
    const page = await get('?limit=2&offset=1', customer.headers);
    expect(page.body.data.items.map((n) => n.title)).toEqual(['N1', 'N0']);
    expect((await get('?limit=0', customer.headers)).status).toBe(400);
  });

  it('never shows or changes another customer\'s notifications', async () => {
    const mine = await loginAs('customer');
    const theirs = await loginAs('customer', 'theirs@example.com');
    const { id } = await make(theirs.id);
    expect((await get('', mine.headers)).body.data.items).toHaveLength(0);
    expect((await request(app).post(`/api/v1/notifications/${id}/read`).set(mine.headers)).status).toBe(404);
    expect((await db('notifications').where({ id }).first()).read_at).toBeNull();
  });
});

describe('preferences', () => {
  const patch = (headers, body) => request(app).patch('/api/v1/notifications/preferences').set(headers).send(body);

  it('start with everything on and change one category at a time', async () => {
    const customer = await loginAs('customer');
    const start = await get('/preferences', customer.headers);
    expect(start.body.data).toEqual({ promotions: true, geofence: true, orders: true, payments: true, loyalty: true, rewards: true });
    const off = await patch(customer.headers, { orders: false });
    expect(off.body.data).toMatchObject({ orders: false, payments: true });
    expect((await patch(customer.headers, { payments: false })).body.data).toMatchObject({ orders: false, payments: false });
    expect((await patch(customer.headers, { orders: true })).body.data.orders).toBe(true);
  });

  it('reject unknown categories, wrong values and empty requests', async () => {
    const customer = await loginAs('customer');
    expect((await patch(customer.headers, {})).status).toBe(400);
    expect((await patch(customer.headers, { chat: false })).status).toBe(400);
    expect((await patch(customer.headers, { orders: 'no' })).status).toBe(400);
  });
});

describe('push tokens', () => {
  const token = 'ExponentPushToken[abc123_XYZ-9]';
  const register = (headers, body) => request(app).post('/api/v1/notifications/push-tokens').set(headers).send(body);

  it('registers a phone, ignores repeats, and moves it to the customer who signs in on it', async () => {
    const one = await loginAs('customer');
    const two = await loginAs('customer', 'two@example.com');
    expect((await register(one.headers, { token, platform: 'android' })).status).toBe(200);
    await register(one.headers, { token, platform: 'android' });
    expect(await db('push_tokens')).toHaveLength(1);
    await register(two.headers, { token, platform: 'ios' });
    expect(await db('push_tokens').first()).toMatchObject({ user_id: two.id, platform: 'ios' });
  });

  it('removes only the caller\'s own token and checks the format', async () => {
    const one = await loginAs('customer');
    const two = await loginAs('customer', 'two@example.com');
    await register(one.headers, { token, platform: 'ios' });
    await request(app).delete('/api/v1/notifications/push-tokens').set(two.headers).send({ token });
    expect(await db('push_tokens')).toHaveLength(1);
    await request(app).delete('/api/v1/notifications/push-tokens').set(one.headers).send({ token });
    expect(await db('push_tokens')).toHaveLength(0);
    expect((await register(one.headers, { token: 'not-a-token', platform: 'ios' })).status).toBe(400);
    expect((await register(one.headers, { token, platform: 'windows' })).status).toBe(400);
  });
});
