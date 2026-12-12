import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { paymentNotCompleted, refundFailed } from '../src/modules/notifications/events.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role, email = `${role}@example.com`, language = 'en') {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date(), preferred_language: language,
  });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id, nearby_promotions_opt_in: true, location_permission_state: 'background' });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}

let latte;
async function clean() {
  await db('audit_logs').del();
  await db('geofence_notifications').del();
  await db('push_tickets').del();
  await db('notifications').del();
  await db('notification_preferences').del();
  await db('reward_redemptions').del();
  await db('refunds').del();
  await db('points_transactions').del();
  await db('payments').del();
  await db('order_time_proposals').del();
  await db('order_status_history').del();
  await db('order_item_options').del();
  await db('order_items').del();
  await db('orders').del();
  await db('order_counters').del();
  await db('promotions').del();
  await db('rewards').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
  await db('business_settings').where({ id: 1 }).update({ latitude: null, longitude: null });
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

const place = async (customer, extra = {}) => (await request(app).post('/api/v1/orders').set(customer.headers).send({
  orderType: 'takeout', clientRequestId: randomUUID(), items: [{ productId: latte, quantity: 1 }], ...extra,
})).body.data;
const move = (staff, id, expectedStatus, status, note) => request(app).post(`/api/v1/queue/orders/${id}/status`).set(staff.headers)
  .send({ expectedStatus, status, ...(note ? { note } : {}) });
const inbox = async (customer) => (await request(app).get('/api/v1/notifications').set(customer.headers)).body.data.items.map((n) => `${n.category}: ${n.title}`);
const texts = async (customer) => (await db('notifications').where({ user_id: customer.id }).orderBy('id')).map((n) => `${n.title} | ${n.body}`);

describe('order updates', () => {
  it('tells the customer at each step, and the points and payment too', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const order = await place(customer);
    await move(staff, order.id, 'pending', 'confirmed');
    await move(staff, order.id, 'confirmed', 'preparing');
    await request(app).post(`/api/v1/payments/orders/${order.id}/cash`).set(staff.headers);
    await move(staff, order.id, 'preparing', 'ready_for_pickup');
    await move(staff, order.id, 'ready_for_pickup', 'completed');

    expect((await inbox(customer)).reverse()).toEqual([
      'orders: Order confirmed',
      'orders: We are preparing your order',
      'payments: Payment received',
      'orders: Your order is ready',
      'orders: Order completed',
      'loyalty: Points earned',
    ]);
    const kinds = (await db('notifications').where({ user_id: customer.id }).orderBy('id')).map((n) => n.dedupe_key);
    expect(kinds).toEqual([
      `order:${order.id}:confirmed`, `order:${order.id}:preparing`, `payment:${(await db('payments').first()).id}:paid`,
      `order:${order.id}:ready_for_pickup`, `order:${order.id}:completed`, `points:${order.id}`,
    ]);
    expect((await texts(customer)).join('\n')).toContain(`Order ${order.orderNumber} is ready for pickup.`);
  });

  it('gives the reason when the shop rejects or cancels, and writes Filipino for Filipino customers', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer', 'fil@example.com', 'fil');
    const order = await place(customer);
    await move(staff, order.id, 'pending', 'rejected', 'Wala nang stock');
    const [row] = await texts(customer);
    expect(row).toContain('Hindi natanggap ang order');
    expect(row).toContain('Dahilan: Wala nang stock');

    const english = await loginAs('customer', 'en@example.com');
    const second = await place(english);
    await move(staff, second.id, 'pending', 'confirmed');
    await move(staff, second.id, 'confirmed', 'cancelled', 'Machine broke');
    expect((await texts(english)).at(-1)).toContain('Reason: Machine broke');
  });

  it('does not notify the customer about their own cancellation or a failed status change', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const order = await place(customer);
    await move(staff, order.id, 'confirmed', 'preparing'); // stale: refused
    await request(app).post(`/api/v1/orders/${order.id}/cancel`).set(customer.headers);
    expect(await db('notifications')).toHaveLength(0);
  });

  it('announces an alternative pickup time', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const at = new Date(Date.now() + 5 * 3600_000).toISOString();
    const order = await place(customer, { scheduledFor: at });
    const proposed = new Date(Date.now() + 6 * 3600_000).toISOString();
    expect((await request(app).post(`/api/v1/queue/orders/${order.id}/propose-time`).set(staff.headers).send({ proposedFor: proposed })).status).toBe(200);
    expect(await inbox(customer)).toEqual(['orders: New pickup time suggested']);
  });

  it('keeps the record but skips the push when the customer switched orders off', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    await db('notification_preferences').insert({ user_id: customer.id, orders: false });
    const order = await place(customer);
    await move(staff, order.id, 'pending', 'confirmed');
    const row = await db('notifications').first();
    expect(row).toMatchObject({ category: 'orders', push_status: 'skipped' });
  });
});

describe('refunds and rewards', () => {
  it('tells the customer about a cash refund, once', async () => {
    const staff = await loginAs('staff');
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    const order = await place(customer);
    await move(staff, order.id, 'pending', 'confirmed');
    const paymentId = (await request(app).post(`/api/v1/payments/orders/${order.id}/cash`).set(staff.headers)).body.data.id;
    const refund = (await request(app).post('/api/v1/payments/refunds').set(owner.headers).send({ paymentId, reason: 'requested_by_customer' })).body.data;
    await request(app).post(`/api/v1/payments/refunds/${refund.id}/complete-cash`).set(owner.headers);
    const second = await request(app).post(`/api/v1/payments/refunds/${refund.id}/complete-cash`).set(owner.headers);
    expect(second.status).toBe(409);
    const refunds = (await texts(customer)).filter((t) => t.startsWith('Refund completed'));
    expect(refunds).toEqual([`Refund completed | PHP 120.00 was refunded for order ${order.orderNumber}.`]);
  });

  it('tells the customer when their reward is redeemed', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const [rewardId] = await db('rewards').insert({ name: 'Free latte', required_points: 50 });
    await db('points_transactions').insert({ user_id: customer.id, type: 'adjust', points: 60, note: 'test' });
    const { qrToken } = (await request(app).post('/api/v1/loyalty/redemptions').set(customer.headers).send({ rewardId })).body.data;
    await request(app).post('/api/v1/redemptions/scan').set(staff.headers).send({ token: qrToken });
    expect(await texts(customer)).toEqual(['Reward redeemed | You redeemed Free latte for 50 points.']);
  });
});

describe('geofence offer', () => {
  it('reaches the customer in-app, once per day, under the geofence category', async () => {
    const customer = await loginAs('customer');
    await db('business_settings').where({ id: 1 }).update({ latitude: 14.5995, longitude: 120.9842 });
    await db('promotions').insert({
      title: 'Cold brew deal', offer_type: 'percentage', percent_off: 10, redemption_method: 'automatic', visibility: 'nearby',
      starts_at: new Date(Date.now() - 3600_000), ends_at: new Date(Date.now() + 86_400_000),
    });
    const report = () => request(app).post('/api/v1/geofence/events').set(customer.headers).send({ event: 'enter', latitude: 14.5996, longitude: 120.9842 });
    expect((await report()).body.data.eligible).toBe(true);
    expect((await report()).body.data.reason).toBe('ALREADY_NOTIFIED_TODAY');
    expect(await inbox(customer)).toEqual(['geofence: Cold brew deal']);
  });
});

describe('payment and refund problems', () => {
  it('words them clearly', async () => {
    const customer = await loginAs('customer');
    const order = await place(customer);
    await paymentNotCompleted(db, order.id, 99);
    await refundFailed(db, { id: 5, order_id: order.id, amount_centavos: 100 });
    await paymentNotCompleted(db, order.id, 99); // same event again: nothing new
    expect(await texts(customer)).toEqual([
      `Payment not completed | Your payment for order ${order.orderNumber} did not go through. You can try again.`,
      `Refund problem | Your refund for order ${order.orderNumber} could not be completed. Please ask the shop for help.`,
    ]);
  });
});
