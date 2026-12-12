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

let latte; let cookie;
async function clean() {
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('payments').del();
  await db('order_time_proposals').del();
  await db('order_status_history').del();
  await db('order_item_options').del();
  await db('order_items').del();
  await db('orders').del();
  await db('order_counters').del();
  await db('promotions').del();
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
  [cookie] = await db('products').insert({ category_id: category, name: 'Cookie', base_price_centavos: 6000 });
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const hours = (n) => new Date(Date.now() + n * 3600_000);
const promo = (extra = {}) => db('promotions').insert({
  title: 'Promo', offer_type: 'percentage', percent_off: 10, redemption_method: 'automatic',
  starts_at: hours(-1), ends_at: hours(24), ...extra,
}).then(([id]) => id);
// Two lattes = 24000 centavos.
const cart = (extra = {}) => ({ orderType: 'takeout', items: [{ productId: latte, quantity: 2 }], ...extra });
const quote = (body, headers = {}) => request(app).post('/api/v1/orders/quote').set(headers).send(body);
const checkout = (headers, extra = {}) => request(app).post('/api/v1/orders').set(headers).send(cart({ clientRequestId: randomUUID(), ...extra }));

describe('automatic promotions', () => {
  it('discounts the quote on the server, by percentage', async () => {
    const id = await promo();
    const res = await quote(cart());
    expect(res.body.data).toMatchObject({ subtotalCentavos: 24000, discountCentavos: 2400, totalCentavos: 21600 });
    expect(res.body.data.promotion).toMatchObject({ id, title: 'Promo' });
  });

  it('never takes the total below PHP 1.00', async () => {
    await promo({ offer_type: 'fixed_amount', percent_off: null, amount_off_centavos: 50000 });
    expect((await quote(cart())).body.data).toMatchObject({ discountCentavos: 23900, totalCentavos: 100 });
  });

  it('keeps the PHP 1.00 floor for a 100% promotion too', async () => {
    await promo({ percent_off: 100 });
    expect((await quote(cart())).body.data).toMatchObject({ discountCentavos: 23900, totalCentavos: 100 });
  });

  it('adds a free item as an extra line at no charge', async () => {
    await promo({ offer_type: 'free_item', percent_off: null, free_product_id: cookie });
    const { data } = (await quote(cart())).body;
    expect(data.totalCentavos).toBe(24000);
    expect(data.items.at(-1)).toMatchObject({ productId: cookie, quantity: 1, unitPriceCentavos: 0, lineTotalCentavos: 0 });
  });

  it('skips a free item that is sold out', async () => {
    await promo({ offer_type: 'free_item', percent_off: null, free_product_id: cookie });
    await db('products').where({ id: cookie }).update({ is_available: false });
    const { data } = (await quote(cart())).body;
    expect(data.promotion).toBeNull();
    expect(data.items).toHaveLength(1);
  });

  it('picks only the best one: no stacking', async () => {
    await promo({ title: 'Small', percent_off: 5 });
    const big = await promo({ title: 'Big', percent_off: 20 });
    await promo({ title: 'Mid', offer_type: 'fixed_amount', percent_off: null, amount_off_centavos: 1000 });
    const { data } = (await quote(cart())).body;
    expect(data.promotion.id).toBe(big);
    expect(data.discountCentavos).toBe(4800);
  });

  it('ignores paused, not-started, ended, nearby and below-minimum promotions', async () => {
    await promo({ is_active: false });
    await promo({ starts_at: hours(2) });
    await promo({ starts_at: hours(-9), ends_at: hours(-1) });
    await promo({ visibility: 'nearby' });
    await promo({ min_purchase_centavos: 24001 });
    const { data } = (await quote(cart())).body;
    expect(data).toMatchObject({ promotion: null, discountCentavos: 0, totalCentavos: 24000 });
  });

  it('meets a minimum purchase exactly', async () => {
    await promo({ min_purchase_centavos: 24000 });
    expect((await quote(cart())).body.data.discountCentavos).toBe(2400);
  });
});

describe('audiences', () => {
  const finishOrder = (userId, status = 'completed') => db('orders').insert({
    order_number: `T-${Math.random().toString(36).slice(2, 8)}`, user_id: userId, customer_name: 'x', order_type: 'takeout', status,
    subtotal_centavos: 100, total_centavos: 100, client_request_id: randomUUID(),
  });

  it('gives new, returning and loyal customers their own promotions', async () => {
    const fresh = await loginAs('customer', 'fresh@example.com');
    const regular = await loginAs('customer', 'regular@example.com');
    await finishOrder(regular.id);
    await finishOrder(fresh.id, 'cancelled'); // cancelled orders do not count
    const loyal = await loginAs('customer', 'loyal@example.com');
    await finishOrder(loyal.id); await finishOrder(loyal.id); await finishOrder(loyal.id);
    await promo({ title: 'New', audience: 'new', percent_off: 10 });
    await promo({ title: 'Back', audience: 'returning', percent_off: 15 });
    await promo({ title: 'Loyal', audience: 'loyal', loyal_min_orders: 3, percent_off: 30 });

    expect((await quote(cart(), fresh.headers)).body.data.promotion.title).toBe('New');
    expect((await quote(cart(), regular.headers)).body.data.promotion.title).toBe('Back');
    expect((await quote(cart(), loyal.headers)).body.data.promotion.title).toBe('Loyal');
    // Anonymous visitors only get promotions for everyone.
    expect((await quote(cart())).body.data.promotion).toBeNull();
  });
});

describe('promo codes', () => {
  it('apply with the code, ignoring case, instead of the automatic one', async () => {
    const customer = await loginAs('customer');
    await promo({ title: 'Auto', percent_off: 50 });
    const id = await promo({ title: 'Code', redemption_method: 'code', code: 'WELCOME10', percent_off: 10 });
    const res = await quote(cart({ promoCode: 'welcome10' }), customer.headers);
    expect(res.body.data.promotion.id).toBe(id);
    expect(res.body.data.discountCentavos).toBe(2400);
  });

  it('explains why a code cannot be used', async () => {
    const customer = await loginAs('customer');
    const send = (code) => quote(cart({ promoCode: code }), customer.headers);
    await promo({ redemption_method: 'code', code: 'LATE', ends_at: hours(-1), starts_at: hours(-5) });
    await promo({ redemption_method: 'code', code: 'BIG', min_purchase_centavos: 99999 });
    await promo({ redemption_method: 'code', code: 'ONLYNEW', audience: 'new' });
    await db('orders').insert({
      order_number: 'T-1', user_id: customer.id, customer_name: 'x', order_type: 'takeout', status: 'completed',
      subtotal_centavos: 1, total_centavos: 1, client_request_id: randomUUID(),
    });
    expect((await send('NOPE')).body.error.code).toBe('PROMO_NOT_FOUND');
    expect((await send('LATE')).body.error.code).toBe('PROMO_NOT_ACTIVE');
    expect((await send('BIG')).body.error.code).toBe('PROMO_MIN_PURCHASE');
    expect((await send('ONLYNEW')).body.error.code).toBe('PROMO_NOT_ELIGIBLE');
  });

  it('need a login', async () => {
    await promo({ redemption_method: 'code', code: 'WELCOME10' });
    const res = await quote(cart({ promoCode: 'WELCOME10' }));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('LOGIN_REQUIRED');
  });
});

describe('checkout with a promotion', () => {
  it('saves the discount and records the usage', async () => {
    const customer = await loginAs('customer');
    const id = await promo();
    const res = await checkout(customer.headers);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ subtotalCentavos: 24000, discountCentavos: 2400, totalCentavos: 21600, promotion: { id, title: 'Promo' } });
    const usage = await db('promotion_usages').first();
    expect(usage).toMatchObject({ promotion_id: id, user_id: customer.id, discount_centavos: 2400 });
  });

  it('ignores any amount the app sends', async () => {
    const customer = await loginAs('customer');
    await promo();
    expect((await checkout(customer.headers, { discountCentavos: 24000 })).status).toBe(400);
    expect((await checkout(customer.headers, { totalCentavos: 1 })).status).toBe(400);
  });

  it('records one usage even when the same request is sent twice', async () => {
    const customer = await loginAs('customer');
    await promo();
    const clientRequestId = randomUUID();
    await checkout(customer.headers, { clientRequestId });
    await checkout(customer.headers, { clientRequestId });
    expect(await db('promotion_usages')).toHaveLength(1);
  });

  it('adds the free item to the saved order', async () => {
    const customer = await loginAs('customer');
    await promo({ offer_type: 'free_item', percent_off: null, free_product_id: cookie });
    const res = await checkout(customer.headers);
    expect(res.body.data.items.map((i) => i.name)).toEqual(['Latte', 'Cookie']);
    expect(res.body.data.items[1].lineTotalCentavos).toBe(0);
  });

  it('places a normal order when no promotion applies', async () => {
    const customer = await loginAs('customer');
    const res = await checkout(customer.headers);
    expect(res.body.data).toMatchObject({ discountCentavos: 0, promotion: null, totalCentavos: 24000 });
    expect(await db('promotion_usages')).toHaveLength(0);
  });
});

describe('campaign performance', () => {
  it('reports orders, discounts and revenue per promotion, apart from cancelled orders', async () => {
    const owner = await loginAs('owner');
    const one = await loginAs('customer', 'one@example.com');
    const two = await loginAs('customer', 'two@example.com');
    const id = await promo(); // 10% of 24000 = 2400 per order
    const unused = await promo({ title: 'Unused', redemption_method: 'code', code: 'NOBODY' });
    await checkout(one.headers);
    await checkout(one.headers);
    const third = (await checkout(two.headers)).body.data;
    await db('orders').where({ id: third.id }).update({ status: 'cancelled' });

    const res = await request(app).get(`/api/v1/owner/promotions/${id}/performance`).set(owner.headers);
    expect(res.body.data).toEqual({
      promotionId: id, title: 'Promo', ordersCount: 2, uniqueCustomers: 1, cancelledOrRejectedCount: 1,
      grossSalesCentavos: 48000, discountCentavos: 4800, netRevenueCentavos: 43200,
    });
    const all = (await request(app).get('/api/v1/owner/promotions/performance').set(owner.headers)).body.data;
    expect(all.find((p) => p.promotionId === unused)).toMatchObject({ ordersCount: 0, discountCentavos: 0 });
    expect((await request(app).get('/api/v1/owner/promotions/99999/performance').set(owner.headers)).status).toBe(404);
  });

  it('is for the owner only', async () => {
    expect((await request(app).get('/api/v1/owner/promotions/performance')).status).toBe(401);
    const staff = await loginAs('staff');
    expect((await request(app).get('/api/v1/owner/promotions/performance').set(staff.headers)).status).toBe(403);
  });
});
