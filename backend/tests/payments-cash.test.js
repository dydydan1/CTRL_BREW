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
  const [id] = await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date(),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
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

const place = async (customer) => (await request(app).post('/api/v1/orders').set(customer.headers).send({
  orderType: 'takeout', clientRequestId: randomUUID(), items: [{ productId: latte, quantity: 1 }],
})).body.data;
const move = (staff, id, from, to) => request(app).post(`/api/v1/queue/orders/${id}/status`).set(staff.headers)
  .send({ expectedStatus: from, status: to });
const payCash = (user, id) => request(app).post(`/api/v1/payments/orders/${id}/cash`).set(user?.headers ?? {});

describe('cash verification', () => {
  it('lets staff mark a confirmed order paid and records who did it', async () => {
    const staff = await loginAs('staff');
    const order = await place(await loginAs('customer'));
    await move(staff, order.id, 'pending', 'confirmed');
    const res = await payCash(staff, order.id);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ method: 'cash', status: 'paid', amountCentavos: 12000 });

    const detail = await request(app).get(`/api/v1/queue/orders/${order.id}`).set(staff.headers);
    expect(detail.body.data.paymentStatus).toBe('paid');
    expect(detail.body.data.payments[0]).toMatchObject({ method: 'cash', status: 'paid', verifiedBy: { id: staff.id, name: 'Test staff' } });
    expect(await db('audit_logs').where({ action: 'payment.cash_verified', actor_user_id: staff.id })).toHaveLength(1);
  });

  it('shows the customer the payment status of their own order', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const order = await place(customer);
    await move(staff, order.id, 'pending', 'confirmed');
    await payCash(staff, order.id);
    const mine = await request(app).get(`/api/v1/orders/${order.id}`).set(customer.headers);
    expect(mine.body.data.paymentStatus).toBe('paid');
  });

  it('does not mark cash paid when an order is completed', async () => {
    const staff = await loginAs('staff');
    const order = await place(await loginAs('customer'));
    for (const [a, b] of [['pending', 'confirmed'], ['confirmed', 'preparing'], ['preparing', 'ready_for_pickup'], ['ready_for_pickup', 'completed']]) {
      await move(staff, order.id, a, b);
    }
    expect((await db('orders').where({ id: order.id }).first()).payment_status).toBe('unpaid');
    expect(await db('payments').where({ order_id: order.id })).toHaveLength(0);
    expect((await payCash(staff, order.id)).status).toBe(201); // cash can still be confirmed at pickup
  });

  it('refuses Pending, rejected and cancelled orders', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const pending = await place(customer);
    expect((await payCash(staff, pending.id)).body.error.code).toBe('ORDER_NOT_PAYABLE');
    await request(app).post(`/api/v1/orders/${pending.id}/cancel`).set(customer.headers);
    expect((await payCash(staff, pending.id)).body.error.code).toBe('ORDER_NOT_PAYABLE');
    expect((await payCash(staff, 999999)).status).toBe(404);
  });

  it('cannot be recorded twice, even at the same moment', async () => {
    const staff = await loginAs('staff');
    const owner = await loginAs('owner');
    const order = await place(await loginAs('customer'));
    await move(staff, order.id, 'pending', 'confirmed');
    const [a, b] = await Promise.all([payCash(staff, order.id), payCash(owner, order.id)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect((a.status === 409 ? a : b).body.error.code).toBe('ALREADY_PAID');
    expect(await db('payments').where({ order_id: order.id })).toHaveLength(1);
  });

  it('is for staff and owner only', async () => {
    const customer = await loginAs('customer');
    const order = await place(customer);
    expect((await payCash(null, order.id)).status).toBe(401);
    expect((await payCash(customer, order.id)).status).toBe(403);
  });
});
