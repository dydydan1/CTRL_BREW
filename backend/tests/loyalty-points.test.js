import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const TOKEN = 'test-callback-token';
const fake = {
  client: {
    async createPaymentRequest() { return { paymentRequestId: 'pr-test-1', status: 'REQUIRES_ACTION', checkoutUrl: 'https://pay.example/1' }; },
    async getPaymentRequest() { return { status: 'SUCCEEDED', latestPaymentId: 'py-test-1', failureCode: null }; },
  },
  webhookToken: TOKEN, successUrl: 'app://paid', failureUrl: 'app://failed',
};
const app = createApp({ db, mailer: { async send() {} }, xendit: fake });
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
  await db('refunds').del();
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
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 10000 });
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const place = async (customer) => (await request(app).post('/api/v1/orders').set(customer.headers).send({
  orderType: 'takeout', clientRequestId: randomUUID(), items: [{ productId: latte, quantity: 1 }],
})).body.data;
const move = (staff, id, from, to, note) => request(app).post(`/api/v1/queue/orders/${id}/status`).set(staff.headers)
  .send({ expectedStatus: from, status: to, ...(note ? { note } : {}) });
const cash = (staff, id) => request(app).post(`/api/v1/payments/orders/${id}/cash`).set(staff.headers);
const balance = async (customer) => (await request(app).get('/api/v1/loyalty').set(customer.headers)).body.data;
async function complete(staff, id) {
  for (const [a, b] of [['pending', 'confirmed'], ['confirmed', 'preparing'], ['preparing', 'ready_for_pickup'], ['ready_for_pickup', 'completed']]) {
    await move(staff, id, a, b);
  }
}

describe('earning points', () => {
  it('gives 5 points when an order is completed and the cash is verified (paid first)', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const order = await place(customer);
    await move(staff, order.id, 'pending', 'confirmed');
    await cash(staff, order.id);
    expect((await balance(customer)).balance).toBe(0); // paid but not completed yet
    for (const [a, b] of [['confirmed', 'preparing'], ['preparing', 'ready_for_pickup'], ['ready_for_pickup', 'completed']]) await move(staff, order.id, a, b);
    expect(await balance(customer)).toEqual({ balance: 5, pointsEarned: 5, pointsRedeemed: 0 });
  });

  it('waits for payment: completed but unpaid earns nothing until the cash is verified', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const order = await place(customer);
    await complete(staff, order.id);
    expect((await balance(customer)).balance).toBe(0);
    await cash(staff, order.id);
    expect((await balance(customer)).balance).toBe(5);
  });

  it('works for an online payment too', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const order = await place(customer);
    await move(staff, order.id, 'pending', 'confirmed');
    const started = await request(app).post(`/api/v1/payments/orders/${order.id}/online`).set(customer.headers).send({ method: 'gcash' });
    for (const [a, b] of [['confirmed', 'preparing'], ['preparing', 'ready_for_pickup'], ['ready_for_pickup', 'completed']]) await move(staff, order.id, a, b);
    expect((await balance(customer)).balance).toBe(0);
    await request(app).post('/api/v1/payments/webhooks/xendit').set('x-callback-token', TOKEN)
      .send({ event: 'payment.capture', data: { reference_id: `pay-${started.body.data.paymentId}`, payment_id: 'py-test-1' } });
    expect((await balance(customer)).balance).toBe(5);
  });

  it('gives nothing for rejected or cancelled orders', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const rejected = await place(customer);
    await move(staff, rejected.id, 'pending', 'rejected', 'No stock');
    const cancelled = await place(customer);
    await request(app).post(`/api/v1/orders/${cancelled.id}/cancel`).set(customer.headers);
    expect(await db('points_transactions')).toHaveLength(0);
  });

  it('gives nothing for a fully refunded order', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const order = await place(customer);
    await complete(staff, order.id);
    await db('orders').where({ id: order.id }).update({ payment_status: 'refunded' });
    await db('orders').where({ id: order.id }).update({ payment_status: 'unpaid' });
    await db('orders').where({ id: order.id }).update({ payment_status: 'refunded' });
    expect((await balance(customer)).balance).toBe(0);
  });

  it('gives points only once, however often the order is re-checked, and has no daily limit', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    for (let i = 0; i < 4; i += 1) {
      const order = await place(customer);
      await complete(staff, order.id);
      await cash(staff, order.id);
      await cash(staff, order.id); // second call is refused and changes nothing
    }
    expect(await balance(customer)).toMatchObject({ balance: 20, pointsEarned: 20 });
    expect(await db('points_transactions').where({ type: 'earn' })).toHaveLength(4);
  });
});

describe('viewing points', () => {
  it('shows the newest transactions first with the order number, with paging', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const orders = [];
    for (let i = 0; i < 3; i += 1) {
      const order = await place(customer);
      await complete(staff, order.id);
      await cash(staff, order.id);
      orders.push(order);
    }
    const all = (await request(app).get('/api/v1/loyalty/transactions').set(customer.headers)).body.data;
    expect(all.map((t) => t.orderNumber)).toEqual(orders.map((o) => o.orderNumber).reverse());
    expect(all[0]).toMatchObject({ type: 'earn', points: 5 });
    const page = (await request(app).get('/api/v1/loyalty/transactions?limit=1&offset=1').set(customer.headers)).body.data;
    expect(page).toHaveLength(1);
    expect(page[0].id).toBe(all[1].id);
    expect((await request(app).get('/api/v1/loyalty/transactions?limit=500').set(customer.headers)).status).toBe(400);
  });

  it('keeps each customer\'s points separate and is for customers only', async () => {
    const staff = await loginAs('staff');
    const a = await loginAs('customer', 'a@example.com');
    const b = await loginAs('customer', 'b@example.com');
    const order = await place(a);
    await complete(staff, order.id);
    await cash(staff, order.id);
    expect((await balance(a)).balance).toBe(5);
    expect((await balance(b)).balance).toBe(0);
    expect((await request(app).get('/api/v1/loyalty')).status).toBe(401);
    expect((await request(app).get('/api/v1/loyalty').set(staff.headers)).status).toBe(403);
  });

  it('gives customers no way to change their points', async () => {
    const customer = await loginAs('customer');
    for (const method of ['post', 'put', 'patch', 'delete']) {
      const res = await request(app)[method]('/api/v1/loyalty').set(customer.headers).send({ points: 1000 });
      expect(res.status).toBe(404);
    }
  });
});
