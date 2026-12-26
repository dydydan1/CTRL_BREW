import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { awardIfEligible } from '../src/modules/loyalty/points.service.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });

let latte; let milk; let oat; let token;
async function seed() {
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  [milk] = await db('option_groups').insert({ name: 'Milk', selection_type: 'single', is_required: true, min_select: 1, max_select: 1 });
  [oat] = await db('option_choices').insert({ option_group_id: milk, name: 'Oat', price_delta_centavos: 2000 });
  await db('product_option_groups').insert({ product_id: latte, option_group_id: milk, sort_order: 0 });
  token = `tbl-${randomUUID().slice(0, 12)}`;
  await db('service_points').insert({ kind: 'table', label: 'T1', token });
}

async function clean() {
  await db('points_transactions').del();
  await db('payments').del();
  await db('order_status_history').del();
  await db('order_item_options').del();
  await db('order_items').del();
  await db('orders').del();
  await db('order_counters').del();
  await db('guest_profiles').del();
  await db('service_points').del();
  await db('product_option_groups').del();
  await db('option_choices').del();
  await db('option_groups').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
  await db('operating_hours').update({ is_open: true, open_time: '08:00:00', close_time: '20:00:00' });
}

const guestOrder = (extra = {}) => request(app).post('/api/v1/orders/guest').send({
  orderType: 'dine_in',
  clientRequestId: randomUUID(),
  servicePointToken: token,
  guestName: 'Juan Dela Cruz',
  guestPhone: '09171234567',
  items: [{ productId: latte, quantity: 1, selections: [{ optionGroupId: milk, choiceIds: [oat] }] }],
  ...extra,
});

beforeEach(async () => {
  await clean();
  await seed();
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

describe('guest checkout from a QR code', () => {
  it('places an order with no account, linked to the table and the guest phone', async () => {
    const res = await guestOrder();
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('pending');

    const order = await db('orders').where({ id: res.body.data.id }).first();
    const point = await db('service_points').where({ token }).first();
    expect(order.service_point_id).toBe(point.id);
    expect(order.customer_name).toBe('Juan Dela Cruz');
    const guest = await db('guest_profiles').where({ user_id: order.user_id }).first();
    expect(guest.phone_number).toBe('+639171234567');
  });

  it('reuses the same guest for the same phone number', async () => {
    await guestOrder();
    await guestOrder({ guestPhone: '+639171234567' });
    expect(await db('guest_profiles').count({ n: '*' }).first().then((r) => r.n)).toBe(1);
    expect(await db('orders').count({ n: '*' }).first().then((r) => r.n)).toBe(2);
  });

  it('gives a sixth order from the same number on the same day a 429', async () => {
    for (let i = 0; i < 5; i += 1) expect((await guestOrder()).status).toBe(201);
    const res = await guestOrder();
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('GUEST_DAILY_LIMIT');
  });

  it('keeps a same-request retry as the same order', async () => {
    const body = { clientRequestId: randomUUID() };
    const first = await guestOrder(body);
    const again = await guestOrder(body);
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(first.body.data.id);
  });

  it('refuses a phone number that is not a Philippine mobile', async () => {
    const res = await guestOrder({ guestPhone: '12345' });
    expect(res.status).toBe(400);
  });

  it('refuses a QR code that is switched off', async () => {
    await db('service_points').update({ is_active: false });
    const res = await guestOrder();
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SERVICE_POINT_NOT_FOUND');
  });

  it('never earns points for a guest, even when the order is completed and paid', async () => {
    const res = await guestOrder();
    await db('orders').where({ id: res.body.data.id }).update({ status: 'completed', payment_status: 'paid' });
    const earned = await db.transaction((trx) => awardIfEligible(trx, res.body.data.id));
    expect(earned).toBe(false);
    expect(await db('points_transactions').count({ n: '*' }).first().then((r) => r.n)).toBe(0);
  });
});
