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

let latte; let milk; let oat;
async function seed() {
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  [milk] = await db('option_groups').insert({ name: 'Milk', selection_type: 'single', is_required: true, min_select: 1, max_select: 1 });
  [oat] = await db('option_choices').insert({ option_group_id: milk, name: 'Oat', price_delta_centavos: 2000 });
  await db('product_option_groups').insert({ product_id: latte, option_group_id: milk, sort_order: 0 });
}

async function clean() {
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('payments').del();
  await db('order_time_proposals').del();
  await db('payments').del();
  await db('order_status_history').del();
  await db('order_item_options').del();
  await db('order_items').del();
  await db('orders').del();
  await db('order_counters').del();
  await db('product_option_groups').del();
  await db('option_choices').del();
  await db('option_groups').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('users').del();
  await db('operating_hours').update({ is_open: true, open_time: '08:00:00', close_time: '20:00:00' });
}

const checkout = (headers, extra = {}) => request(app).post('/api/v1/orders').set(headers).send({
  orderType: 'takeout',
  clientRequestId: randomUUID(),
  items: [{ productId: latte, quantity: 2, selections: [{ optionGroupId: milk, choiceIds: [oat] }] }],
  ...extra,
});

beforeEach(async () => {
  await clean();
  await seed();
  // Open all day (the API rejects open == close, so this is written directly).
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

describe('POST /orders', () => {
  it('needs a customer login', async () => {
    expect((await checkout({})).status).toBe(401);
    expect((await checkout(await loginAs('staff'))).status).toBe(403);
  });

  it('saves a Pending order with a number, the customer name, copied prices and a history row', async () => {
    const headers = await loginAs('customer');
    const res = await checkout(headers);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      status: 'pending', paymentStatus: 'unpaid', orderType: 'takeout', customerName: 'Test customer',
      scheduledFor: null, requiresReview: false, subtotalCentavos: 28000, totalCentavos: 28000,
    });
    expect(res.body.data.orderNumber).toMatch(/^\d{6}-001$/);
    expect(res.body.data.items[0]).toMatchObject({
      name: 'Latte', quantity: 2, unitPriceCentavos: 14000, lineTotalCentavos: 28000,
      options: [{ groupName: 'Milk', choiceName: 'Oat', priceDeltaCentavos: 2000 }],
    });
    const history = await db('order_status_history').where({ order_id: res.body.data.id });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ from_status: null, to_status: 'pending', actor_role: 'customer' });
  });

  it('keeps the saved prices when the menu changes later', async () => {
    const headers = await loginAs('customer');
    const created = await checkout(headers);
    await db('products').where({ id: latte }).update({ base_price_centavos: 99900, name: 'Renamed' });
    const res = await request(app).get(`/api/v1/orders/${created.body.data.id}`).set(headers);
    expect(res.body.data.totalCentavos).toBe(28000);
    expect(res.body.data.items[0].name).toBe('Latte');
  });

  it('gives each order of the day the next number', async () => {
    const headers = await loginAs('customer');
    const first = await checkout(headers);
    const second = await checkout(headers);
    expect(first.body.data.orderNumber.endsWith('-001')).toBe(true);
    expect(second.body.data.orderNumber.endsWith('-002')).toBe(true);
  });

  it('numbers stay unique when orders arrive at the same time', async () => {
    const headers = await loginAs('customer');
    const results = await Promise.all(Array.from({ length: 5 }, () => checkout(headers)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(new Set(results.map((r) => r.body.data.orderNumber)).size).toBe(5);
  });

  it('does not create a second order for a repeated request id', async () => {
    const headers = await loginAs('customer');
    const clientRequestId = randomUUID();
    const first = await checkout(headers, { clientRequestId });
    const again = await checkout(headers, { clientRequestId });
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(await db('orders').count({ n: '*' }).first()).toEqual({ n: 1 });

    // The same id sent twice at once still makes only one order.
    const id = randomUUID();
    await Promise.all([checkout(headers, { clientRequestId: id }), checkout(headers, { clientRequestId: id })]);
    expect(await db('orders').count({ n: '*' }).first()).toEqual({ n: 2 });
  });

  it('one request id from two customers makes two orders', async () => {
    const clientRequestId = randomUUID();
    const a = await checkout(await loginAs('customer', 'a@example.com'), { clientRequestId });
    const b = await checkout(await loginAs('customer', 'b@example.com'), { clientRequestId });
    expect(a.body.data.id).not.toBe(b.body.data.id);
  });

  it('saves nothing when the cart is refused', async () => {
    const headers = await loginAs('customer');
    await db('products').where({ id: latte }).update({ is_available: false });
    const res = await checkout(headers);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect(await db('orders').count({ n: '*' }).first()).toEqual({ n: 0 });
  });

  it('saves a scheduled order as Pending for review', async () => {
    const headers = await loginAs('customer');
    const scheduledFor = new Date(Date.now() + 48 * 3_600_000).toISOString();
    const res = await checkout(headers, { scheduledFor });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'pending', requiresReview: true, scheduledFor });
  });

  it('requires a valid client request id', async () => {
    const headers = await loginAs('customer');
    expect((await checkout(headers, { clientRequestId: 'abc' })).status).toBe(400);
    expect((await checkout(headers, { clientRequestId: undefined })).status).toBe(400);
  });
});

describe('reading my orders', () => {
  it('shows only my own orders', async () => {
    const mine = await loginAs('customer', 'mine@example.com');
    const other = await loginAs('customer', 'other@example.com');
    const created = await checkout(mine);
    const list = await request(app).get('/api/v1/orders').set(mine);
    expect(list.body.data.map((o) => o.id)).toEqual([created.body.data.id]);
    expect((await request(app).get('/api/v1/orders').set(other)).body.data).toEqual([]);
    expect((await request(app).get(`/api/v1/orders/${created.body.data.id}`).set(other)).status).toBe(404);
    expect((await request(app).get('/api/v1/orders/abc').set(mine)).status).toBe(400);
  });
});
