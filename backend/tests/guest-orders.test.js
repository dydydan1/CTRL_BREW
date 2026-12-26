import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { awardIfEligible } from '../src/modules/loyalty/points.service.js';
import { createQueueService } from '../src/modules/orders/queue.service.js';
import { createCashService } from '../src/modules/payments/cash.service.js';
import { eraseOldGuestData } from '../src/services/guestEraseWorker.js';

const db = createDatabase();
// Stands in for Xendit: hands out a payment link and reports it as paid.
const xendit = {
  successUrl: 'http://localhost/ok', failureUrl: 'http://localhost/no', webhookToken: 'test',
  client: {
    async createPaymentRequest() { return { paymentRequestId: `pr-${randomUUID()}`, checkoutUrl: 'https://pay.example/x' }; },
    async getPaymentRequest() { return { status: 'SUCCEEDED', latestPaymentId: 'py-1' }; },
  },
};
const sent = [];
const app = createApp({ db, mailer: { async send(mail) { sent.push(mail); } }, xendit });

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
  sent.length = 0;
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

  it('tells staff which table and that it is a guest', async () => {
    await guestOrder();
    const [order] = await createQueueService({ db }).list({});
    expect(order).toMatchObject({ tableLabel: 'T1', isGuest: true });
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

  it('shows the order to whoever holds its secret token, and nothing without it', async () => {
    const { body } = await guestOrder();
    const res = await request(app).get(`/api/v1/orders/guest/${body.data.guestToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: body.data.id, tableLabel: 'T1', status: 'pending' });
    expect((await request(app).get(`/api/v1/orders/guest/${'x'.repeat(24)}`)).status).toBe(404);
  });

  it('does not let a guest schedule an order', async () => {
    const res = await guestOrder({ scheduledFor: new Date(Date.now() + 3_600_000).toISOString() });
    expect(res.status).toBe(400);
  });

  it('emails a receipt once, after payment, and then forgets the address', async () => {
    const { body } = await guestOrder({ guestEmail: 'juan@example.com' });
    await db('orders').where({ id: body.data.id }).update({ status: 'confirmed' });
    const base = `/api/v1/payments/guest/${body.data.guestToken}/online`;
    await request(app).post(base).send({ method: 'gcash' });
    expect(sent).toEqual([]);
    await request(app).post(`${base}/check`);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'juan@example.com', text: expect.stringContaining('1 x Latte') });
    expect((await db('orders').where({ id: body.data.id }).first()).guest_email).toBeNull();
  });

  it('keeps a cash payment even when the receipt cannot be sent', async () => {
    const { body } = await guestOrder({ guestEmail: 'juan@example.com' });
    await db('orders').where({ id: body.data.id }).update({ status: 'confirmed' });
    const [staff] = await db('users').insert({ role_id: (await db('roles').where({ code: 'staff' }).first()).id, full_name: 'Sam', email: 'sam@example.com', password_hash: 'x' });
    const cash = createCashService({ db, mailer: { async send() { throw new Error('down'); } } });
    await expect(cash.verify({ id: staff, role: 'staff' }, body.data.id, {})).resolves.toMatchObject({ status: 'paid' });
    await db('audit_logs').where({ actor_user_id: staff }).del();
  });

  it('refuses an email address that is not one', async () => {
    expect((await guestOrder({ guestEmail: 'juan@' })).status).toBe(400);
  });

  it('erases a guest\'s name, phone and link after 90 days, and keeps the order', async () => {
    const { body } = await guestOrder({ guestEmail: 'juan@example.com' });
    const day = 86_400_000;
    expect(await eraseOldGuestData(db, new Date(Date.now() + 89 * day))).toEqual({ orders: 0, guests: 0 });
    expect(await eraseOldGuestData(db, new Date(Date.now() + 91 * day))).toEqual({ orders: 1, guests: 1 });

    const order = await db('orders').where({ id: body.data.id }).first();
    expect(order).toMatchObject({ customer_name: 'Guest', guest_token: null, guest_email: null, total_centavos: body.data.totalCentavos });
    expect((await db('users').where({ id: order.user_id }).first()).full_name).toBe('Guest');
    expect((await db('guest_profiles').where({ user_id: order.user_id }).first()).phone_number).toBe(`erased-${order.user_id}`);
    // Running again changes nothing.
    expect(await eraseOldGuestData(db, new Date(Date.now() + 92 * day))).toEqual({ orders: 0, guests: 0 });
  });

  it('lets a guest pay online with the order token once the shop confirms', async () => {
    const { body } = await guestOrder();
    const base = `/api/v1/payments/guest/${body.data.guestToken}/online`;
    expect((await request(app).post(base).send({ method: 'gcash' })).body.error.code).toBe('ORDER_NOT_PAYABLE');
    await db('orders').where({ id: body.data.id }).update({ status: 'confirmed' });
    const started = await request(app).post(base).send({ method: 'gcash' });
    expect(started.status).toBe(201);
    expect(started.body.data.checkoutUrl).toBe('https://pay.example/x');
    expect((await request(app).post(`${base}/check`)).body.data.status).toBe('paid');
    expect(sent).toEqual([]); // no email was given, so no receipt
    expect((await request(app).post(`/api/v1/payments/guest/${'x'.repeat(24)}/online`).send({ method: 'gcash' })).status).toBe(404);
  });
});
