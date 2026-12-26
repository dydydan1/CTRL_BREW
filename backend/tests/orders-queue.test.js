import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role, email = `${role}@example.com`) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date(),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}

let latte;
async function clean() {
  await db('audit_logs').del();
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('payments').del();
  await db('order_time_proposals').del();
  await db('order_status_history').del();
  await db('order_item_options').del();
  await db('order_items').del();
  await db('orders').del();
  await db('order_counters').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('users').del();
  await db('operating_hours').update({ is_open: true, open_time: '08:00:00', close_time: '20:00:00' });
}

beforeEach(async () => {
  await clean();
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const place = async (headers) => (await request(app).post('/api/v1/orders').set(headers).send({
  orderType: 'dine_in', clientRequestId: randomUUID(), items: [{ productId: latte, quantity: 1 }],
})).body.data;
const move = (headers, id, expectedStatus, status, note) => request(app)
  .post(`/api/v1/queue/orders/${id}/status`).set(headers).send({ expectedStatus, status, ...(note ? { note } : {}) });

describe('queue access', () => {
  it('is for staff and owner only', async () => {
    const customer = await loginAs('customer');
    expect((await request(app).get('/api/v1/queue/orders')).status).toBe(401);
    expect((await request(app).get('/api/v1/queue/orders').set(customer)).status).toBe(403);
    expect((await request(app).get('/api/v1/queue/orders').set(await loginAs('staff'))).status).toBe(200);
    expect((await request(app).get('/api/v1/queue/orders').set(await loginAs('owner'))).status).toBe(200);
  });
});

describe('shared queue', () => {
  it('shows every customer\'s active orders, oldest first, and filters by status', async () => {
    const staff = await loginAs('staff');
    const a = await place(await loginAs('customer', 'a@example.com'));
    const b = await place(await loginAs('customer', 'b@example.com'));
    await move(staff, a.id, 'pending', 'confirmed');
    await move(staff, b.id, 'pending', 'rejected', 'Out of beans');

    let list = await request(app).get('/api/v1/queue/orders').set(staff);
    expect(list.body.data.map((o) => o.id)).toEqual([a.id]); // rejected is no longer active
    expect(list.body.data[0]).toMatchObject({ tableLabel: null, isGuest: false });
    list = await request(app).get('/api/v1/queue/orders?status=rejected').set(staff);
    expect(list.body.data.map((o) => o.id)).toEqual([b.id]);
    expect((await request(app).get('/api/v1/queue/orders?status=nope').set(staff)).status).toBe(400);
  });

  it('shows one order with its history', async () => {
    const staff = await loginAs('staff');
    const order = await place(await loginAs('customer'));
    await move(staff, order.id, 'pending', 'confirmed');
    const res = await request(app).get(`/api/v1/queue/orders/${order.id}`).set(staff);
    expect(res.body.data.history.map((h) => h.toStatus)).toEqual(['pending', 'confirmed']);
    expect((await request(app).get('/api/v1/queue/orders/999999').set(staff)).status).toBe(404);
  });
});

describe('status changes', () => {
  it('walks an order through to Completed, recording history and the audit log', async () => {
    const staff = await loginAs('staff');
    const order = await place(await loginAs('customer'));
    for (const [from, to] of [['pending', 'confirmed'], ['confirmed', 'preparing'], ['preparing', 'ready_for_pickup'], ['ready_for_pickup', 'completed']]) {
      const res = await move(staff, order.id, from, to);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(to);
    }
    const history = await db('order_status_history').where({ order_id: order.id }).orderBy('id');
    expect(history.map((h) => h.to_status)).toEqual(['pending', 'confirmed', 'preparing', 'ready_for_pickup', 'completed']);
    expect(history[1]).toMatchObject({ actor_role: 'staff', from_status: 'pending' });
    expect(await db('audit_logs').where({ action: 'order.status_change' })).toHaveLength(4);
  });

  it('refuses moves that skip a step or go backwards', async () => {
    const staff = await loginAs('staff');
    const order = await place(await loginAs('customer'));
    expect((await move(staff, order.id, 'pending', 'preparing')).body.error.code).toBe('INVALID_TRANSITION');
    expect((await move(staff, order.id, 'pending', 'cancelled', 'x')).body.error.code).toBe('INVALID_TRANSITION');
    await move(staff, order.id, 'pending', 'confirmed');
    expect((await move(staff, order.id, 'confirmed', 'pending')).body.error.code).toBe('INVALID_TRANSITION');
  });

  it('lets staff cancel a confirmed or preparing order with a reason, but not a ready one', async () => {
    const staff = await loginAs('staff');
    const order = await place(await loginAs('customer'));
    await move(staff, order.id, 'pending', 'confirmed');
    expect((await move(staff, order.id, 'confirmed', 'cancelled')).status).toBe(400); // no reason
    const res = await move(staff, order.id, 'confirmed', 'cancelled', 'Out of milk');
    expect(res.body.data).toMatchObject({ status: 'cancelled' });
    const second = await place(await loginAs('customer', 'c2@example.com'));
    for (const [from, to] of [['pending', 'confirmed'], ['confirmed', 'preparing'], ['preparing', 'ready_for_pickup']]) await move(staff, second.id, from, to);
    expect((await move(staff, second.id, 'ready_for_pickup', 'cancelled', 'x')).body.error.code).toBe('INVALID_TRANSITION');
  });

  it('needs a reason to reject, and a rejected order stays rejected', async () => {
    const staff = await loginAs('staff');
    const order = await place(await loginAs('customer'));
    expect((await move(staff, order.id, 'pending', 'rejected')).status).toBe(400);
    const ok = await move(staff, order.id, 'pending', 'rejected', 'Closing early');
    expect(ok.body.data.history.at(-1)).toMatchObject({ toStatus: 'rejected', note: 'Closing early' });
    expect((await move(staff, order.id, 'rejected', 'confirmed')).body.error.code).toBe('INVALID_TRANSITION');
  });

  it('refuses a stale screen: the second of two staff updates loses', async () => {
    const one = await loginAs('staff', 's1@example.com');
    const two = await loginAs('staff', 's2@example.com');
    const order = await place(await loginAs('customer'));
    const [a, b] = await Promise.all([move(one, order.id, 'pending', 'confirmed'), move(two, order.id, 'pending', 'rejected', 'No')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.error.code).toBe('ORDER_CHANGED');
    expect(await db('order_status_history').where({ order_id: order.id })).toHaveLength(2);
  });

  it('is 404 for an unknown order and staff only', async () => {
    expect((await move(await loginAs('staff'), 999999, 'pending', 'confirmed')).status).toBe(404);
    expect((await move(await loginAs('customer'), 1, 'pending', 'confirmed')).status).toBe(403);
  });
});

describe('customer cancel', () => {
  it('works while Pending and is recorded', async () => {
    const customer = await loginAs('customer');
    const order = await place(customer);
    const res = await request(app).post(`/api/v1/orders/${order.id}/cancel`).set(customer);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(await db('order_status_history').where({ order_id: order.id, to_status: 'cancelled', actor_role: 'customer' })).toHaveLength(1);
  });

  it('is refused once the shop has confirmed, and for someone else\'s order', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const other = await loginAs('customer', 'other@example.com');
    const order = await place(customer);
    expect((await request(app).post(`/api/v1/orders/${order.id}/cancel`).set(other)).status).toBe(404);
    await move(staff, order.id, 'pending', 'confirmed');
    const res = await request(app).post(`/api/v1/orders/${order.id}/cancel`).set(customer);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ORDER_NOT_CANCELLABLE');
  });

  it('cannot be undone by staff afterwards', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const order = await place(customer);
    await request(app).post(`/api/v1/orders/${order.id}/cancel`).set(customer);
    expect((await move(staff, order.id, 'pending', 'confirmed')).body.error.code).toBe('ORDER_CHANGED');
  });
});
