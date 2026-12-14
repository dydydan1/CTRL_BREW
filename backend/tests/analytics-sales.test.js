import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';
import { periodKey, periodsIn, toRange } from '../src/modules/analytics/range.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;
let customerId;

async function loginAs(role, email = `${role}@example.com`) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({ role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date() });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}
async function clean() {
  await db('audit_logs').del();
  await db('refunds').del();
  await db('payments').del();
  await db('order_status_history').del();
  await db('order_items').del();
  await db('orders').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => { await clean(); await db.destroy(); });

// Philippine time is UTC+8: '2026-12-10T20:00Z' is 04:00 on 11 Dec in Manila.
async function addOrder({ status = 'completed', type = 'takeout', subtotal = 10000, discount = 0, created = '2026-12-10T02:00:00Z', completed = created, method = 'cash', paid = true }) {
  const [id] = await db('orders').insert({
    order_number: `T-${Math.random().toString(36).slice(2, 8)}`, user_id: customerId, customer_name: 'x', order_type: type, status,
    subtotal_centavos: subtotal, discount_centavos: discount, total_centavos: subtotal - discount, client_request_id: randomUUID(), created_at: new Date(created),
  });
  if (status === 'completed') await db('order_status_history').insert({ order_id: id, from_status: 'ready_for_pickup', to_status: 'completed', actor_role: 'staff', created_at: new Date(completed) });
  let paymentId = null;
  if (paid) [paymentId] = await db('payments').insert({ order_id: id, method, status: 'paid', amount_centavos: subtotal - discount, paid_at: new Date(created) });
  return { id, paymentId };
}
const addRefund = (order, amount, at) => db('refunds').insert({
  payment_id: order.paymentId, order_id: order.id, amount_centavos: amount, reason: 'other', status: 'refunded', refunded_at: new Date(at),
});
const get = (owner, path) => request(app).get(`/api/v1/owner/analytics${path}`).set(owner.headers);

describe('range helpers', () => {
  it('uses Manila days and week/month starts', () => {
    const r = toRange({ from: '2026-12-01', to: '2026-12-03' });
    expect(r.days).toBe(3);
    expect(r.start.toISOString()).toBe('2026-11-30T16:00:00.000Z');
    expect(r.end.toISOString()).toBe('2026-12-03T16:00:00.000Z');
    expect(periodKey('2026-12-13', 'week')).toBe('2026-12-07'); // Sunday belongs to the week of Monday 7 Dec
    expect(periodKey('2026-12-14', 'week')).toBe('2026-12-14');
    expect(periodKey('2026-12-20', 'month')).toBe('2026-12-01');
    expect(periodsIn(toRange({ from: '2026-11-29', to: '2026-12-02' }), 'month')).toEqual(['2026-11-01', '2026-12-01']);
  });
});

describe('access and validation', () => {
  it('is owner only and checks dates', async () => {
    expect((await request(app).get('/api/v1/owner/analytics/revenue')).status).toBe(401);
    expect((await get(await loginAs('staff'), '/revenue')).status).toBe(403);
    const owner = await loginAs('owner');
    expect((await get(owner, '/revenue?from=2026-12-10&to=2026-12-01')).status).toBe(400);
    expect((await get(owner, '/revenue?from=2024-01-01&to=2026-12-01')).status).toBe(400);
    expect((await get(owner, '/revenue?from=2026-02-30')).status).toBe(400);
    expect((await get(owner, '/revenue?interval=year')).status).toBe(400);
    expect((await get(owner, '/revenue')).status).toBe(200);
  });
});

describe('revenue', () => {
  it('separates gross, discounts, refunds and net, counting completed sales only', async () => {
    const owner = await loginAs('owner');
    customerId = (await loginAs('customer')).id;
    const a = await addOrder({ subtotal: 20000, discount: 2000, created: '2026-12-10T02:00:00Z' });
    await addOrder({ subtotal: 10000, created: '2026-12-11T02:00:00Z' });
    await addOrder({ status: 'cancelled', subtotal: 99900, created: '2026-12-10T03:00:00Z' });
    await addOrder({ status: 'preparing', subtotal: 88800, created: '2026-12-10T03:00:00Z' });
    await addOrder({ subtotal: 5000, created: '2026-12-01T02:00:00Z' }); // outside the range
    await addRefund(a, 3000, '2026-12-11T05:00:00Z');
    const cancelled = await addOrder({ status: 'cancelled', subtotal: 7000, created: '2026-12-10T03:00:00Z' });
    await addRefund(cancelled, 7000, '2026-12-10T06:00:00Z'); // refund of a non-sale does not reduce revenue

    const res = await get(owner, '/revenue?from=2026-12-10&to=2026-12-12');
    expect(res.status).toBe(200);
    expect(res.body.data.totals).toEqual({
      completedOrders: 2, grossSalesCentavos: 30000, discountsCentavos: 2000, refundsCentavos: 3000, netRevenueCentavos: 25000,
    });
    expect(res.body.data.series.map((r) => [r.period, r.completedOrders, r.netRevenueCentavos])).toEqual([
      ['2026-12-10', 1, 18000], ['2026-12-11', 1, 7000], ['2026-12-12', 0, 0],
    ]);

    const monthly = await get(owner, '/revenue?from=2026-12-01&to=2026-12-31&interval=month');
    expect(monthly.body.data.series).toHaveLength(1);
    expect(monthly.body.data.totals.grossSalesCentavos).toBe(35000);
    const weekly = await get(owner, '/revenue?from=2026-12-01&to=2026-12-31&interval=week');
    expect(weekly.body.data.series[0].period).toBe('2026-11-30');
  });

  it('dates a sale by Manila day and by when it was completed', async () => {
    const owner = await loginAs('owner');
    customerId = (await loginAs('customer')).id;
    // Placed on 10 Dec, completed 20:00 UTC = 04:00 on 11 Dec in Manila.
    await addOrder({ subtotal: 10000, created: '2026-12-10T10:00:00Z', completed: '2026-12-10T20:00:00Z' });
    const res = await get(owner, '/revenue?from=2026-12-10&to=2026-12-11');
    expect(res.body.data.series.map((r) => [r.period, r.completedOrders])).toEqual([['2026-12-10', 0], ['2026-12-11', 1]]);
  });
});

describe('orders and payments', () => {
  it('breaks orders down by status and type, and payments by method', async () => {
    const owner = await loginAs('owner');
    customerId = (await loginAs('customer')).id;
    const cash = await addOrder({ type: 'dine_in', subtotal: 10000, method: 'cash' });
    await addOrder({ type: 'takeout', subtotal: 20000, method: 'gcash' });
    await addOrder({ status: 'pending', type: 'takeout', paid: false });
    await addOrder({ status: 'rejected', type: 'dine_in', paid: false });
    await addRefund(cash, 4000, '2026-12-10T05:00:00Z');

    const orders = (await get(owner, '/orders?from=2026-12-10&to=2026-12-10')).body.data;
    expect(orders.totalOrders).toBe(4);
    expect(orders.byStatus).toMatchObject({ completed: 2, pending: 1, rejected: 1, cancelled: 0 });
    expect(orders.byType).toEqual({ dine_in: { orders: 2, completed: 1 }, takeout: { orders: 2, completed: 1 } });

    const payments = (await get(owner, '/payments?from=2026-12-10&to=2026-12-10')).body.data.methods;
    expect(payments).toEqual([
      { method: 'gcash', paymentsCount: 1, paidCentavos: 20000, refundedCentavos: 0, netCentavos: 20000 },
      { method: 'cash', paymentsCount: 1, paidCentavos: 10000, refundedCentavos: 4000, netCentavos: 6000 },
    ]);
    expect((await get(owner, '/payments?from=2026-11-01&to=2026-11-02')).body.data.methods).toEqual([]);
  });
});
