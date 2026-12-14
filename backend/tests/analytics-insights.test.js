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
let owner; let ana; let ben;
let latte; let mocha; let tea;

async function addUser(role, email, createdAt = new Date()) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${email}`, email, password_hash: passwordHash, email_verified_at: new Date(), created_at: createdAt,
  });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  return id;
}
async function clean() {
  await db('audit_logs').del();
  await db('promotion_usages').del();
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('order_status_history').del();
  await db('order_items').del();
  await db('orders').del();
  await db('promotions').del();
  await db('rewards').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(async () => {
  await clean();
  const ownerId = await addUser('owner', 'owner@example.com');
  ana = await addUser('customer', 'ana@example.com', new Date('2026-12-10T02:00:00Z'));
  ben = await addUser('customer', 'ben@example.com', new Date('2026-11-01T02:00:00Z'));
  const login = await request(app).post('/api/v1/auth/login').send({ email: 'owner@example.com', password: PASSWORD });
  owner = { id: ownerId, headers: { Authorization: `Bearer ${login.body.data.accessToken}` } };
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  [mocha] = await db('products').insert({ category_id: category, name: 'Mocha', base_price_centavos: 13000 });
  [tea] = await db('products').insert({ category_id: category, name: 'Tea', base_price_centavos: 9000 });
});
afterAll(async () => { await clean(); await db.destroy(); });

async function addOrder(userId, lines, { status = 'completed', at = '2026-12-10T02:00:00Z', discount = 0 } = {}) {
  const subtotal = lines.reduce((sum, [, qty, price]) => sum + qty * price, 0);
  const [id] = await db('orders').insert({
    order_number: `T-${Math.random().toString(36).slice(2, 8)}`, user_id: userId, customer_name: 'x', order_type: 'takeout', status,
    subtotal_centavos: subtotal, discount_centavos: discount, total_centavos: subtotal - discount, client_request_id: randomUUID(), created_at: new Date(at),
  });
  for (const [productId, quantity, price] of lines) {
    await db('order_items').insert({ order_id: id, product_id: productId, product_name: 'n', quantity, unit_price_centavos: price, line_total_centavos: quantity * price });
  }
  if (status === 'completed') await db('order_status_history').insert({ order_id: id, from_status: 'ready_for_pickup', to_status: 'completed', actor_role: 'staff', created_at: new Date(at) });
  return id;
}
const get = (path) => request(app).get(`/api/v1/owner/analytics${path}`).set(owner.headers);
const RANGE = 'from=2026-12-10&to=2026-12-12';

describe('products', () => {
  it('ranks best and least selling from completed orders only', async () => {
    await addOrder(ana, [[latte, 3, 12000], [mocha, 1, 13000]]);
    await addOrder(ben, [[latte, 1, 12000]]);
    await addOrder(ben, [[mocha, 9, 13000]], { status: 'cancelled' });
    await addOrder(ben, [[mocha, 9, 13000]], { at: '2026-11-01T02:00:00Z' }); // outside the range

    const res = (await get(`/products?${RANGE}&limit=2`)).body.data;
    expect(res.bestSelling).toEqual([
      { productId: latte, name: 'Latte', quantitySold: 4, salesCentavos: 48000 },
      { productId: mocha, name: 'Mocha', quantitySold: 1, salesCentavos: 13000 },
    ]);
    expect(res.leastSelling[0]).toEqual({ productId: tea, name: 'Tea', quantitySold: 0, salesCentavos: 0 });
    expect(res.leastSelling[1].name).toBe('Mocha');

    await db('products').where({ id: tea }).update({ archived_at: new Date() });
    expect((await get(`/products?${RANGE}&limit=1`)).body.data.leastSelling[0].name).toBe('Mocha');
  });
});

describe('customers', () => {
  it('counts new and active customers', async () => {
    await addOrder(ana, [[latte, 1, 12000]], { status: 'pending' });
    await addOrder(ana, [[latte, 1, 12000]]);
    await addOrder(ben, [[latte, 1, 12000]], { status: 'cancelled' });
    const res = (await get(`/customers?${RANGE}`)).body.data;
    expect(res).toMatchObject({ newCustomers: 1, activeCustomers: 1, totalCustomers: 2 });
  });
});

describe('loyalty', () => {
  it('reports points and reward redemption performance', async () => {
    const [reward] = await db('rewards').insert({ name: 'Free coffee', required_points: 50 });
    const [other] = await db('rewards').insert({ name: 'Free cake', required_points: 80 });
    const day = new Date('2026-12-10T03:00:00Z');
    await db('points_transactions').insert([
      { user_id: ana, type: 'earn', points: 5, created_at: day },
      { user_id: ana, type: 'earn', points: 5, created_at: day },
      { user_id: ana, type: 'redeem', points: -50, created_at: day },
      { user_id: ana, type: 'earn', points: 5, created_at: new Date('2026-11-01T00:00:00Z') },
    ]);
    const expires = new Date('2026-12-11T03:00:00Z');
    await db('reward_redemptions').insert([
      { user_id: ana, reward_id: reward, points: 50, status: 'redeemed', expires_at: expires, created_at: day, redeemed_at: day },
      { user_id: ana, reward_id: reward, points: 50, status: 'expired', expires_at: expires, created_at: day },
      { user_id: ben, reward_id: reward, points: 50, status: 'cancelled', expires_at: expires, created_at: day },
    ]);
    const res = (await get(`/loyalty?${RANGE}`)).body.data;
    expect(res).toMatchObject({ pointsEarned: 10, pointsRedeemed: 50, pointsAdjusted: 0 });
    expect(res.rewards.find((r) => r.rewardId === reward)).toMatchObject({ requested: 3, redeemed: 1, expired: 1, cancelled: 1, pointsRedeemed: 50 });
    expect(res.rewards.find((r) => r.rewardId === other)).toMatchObject({ requested: 0, redeemed: 0, pointsRedeemed: 0 });
  });
});

describe('promotions', () => {
  it('reports campaign results inside the date range', async () => {
    const base = { offer_type: 'percentage', percent_off: 10, redemption_method: 'automatic', starts_at: new Date('2026-12-01'), ends_at: new Date('2026-12-31') };
    const [promo] = await db('promotions').insert({ ...base, title: 'Ten off' });
    const [idle] = await db('promotions').insert({ ...base, title: 'Idle' });
    const used = await addOrder(ana, [[latte, 1, 10000]], { discount: 1000 });
    const dropped = await addOrder(ben, [[latte, 1, 10000]], { status: 'cancelled', discount: 1000 });
    const old = await addOrder(ben, [[latte, 1, 10000]], { discount: 1000, at: '2026-11-01T02:00:00Z' });
    for (const [order, user] of [[used, ana], [dropped, ben], [old, ben]]) {
      await db('promotion_usages').insert({ promotion_id: promo, order_id: order, user_id: user, discount_centavos: 1000 });
    }
    const res = (await get(`/promotions?${RANGE}`)).body.data.promotions;
    expect(res.find((p) => p.promotionId === promo)).toMatchObject({
      completedOrders: 1, uniqueCustomers: 1, grossSalesCentavos: 10000, discountCentavos: 1000, netRevenueCentavos: 9000,
    });
    expect(res.find((p) => p.promotionId === idle)).toMatchObject({ completedOrders: 0, grossSalesCentavos: 0 });
    expect(res[0].promotionId).toBe(promo);
  });
});

describe('access', () => {
  it('is owner only and validates the range', async () => {
    expect((await request(app).get('/api/v1/owner/analytics/loyalty')).status).toBe(401);
    expect((await get('/products?limit=0')).status).toBe(400);
    expect((await get('/promotions?from=bad')).status).toBe(400);
  });
});
