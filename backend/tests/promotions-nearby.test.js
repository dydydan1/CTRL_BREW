import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { distanceMeters } from '../src/utils/geo.js';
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

const SHOP = { latitude: 14.5995, longitude: 120.9842 };
// 0.0009 degrees of latitude is about 100 m; 0.0027 is about 300 m.
const at = (metersNorth) => ({ latitude: SHOP.latitude + metersNorth * 0.000009, longitude: SHOP.longitude });

let latte;
async function clean() {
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
  await db('business_settings').where({ id: 1 }).update({ latitude: null, longitude: null, geofence_radius_meters: 200 });
  await db('operating_hours').update({ is_open: true, open_time: '08:00:00', close_time: '20:00:00' });
}

beforeEach(async () => {
  await clean();
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
  await db('business_settings').where({ id: 1 }).update({ latitude: SHOP.latitude, longitude: SHOP.longitude });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const hours = (n) => new Date(Date.now() + n * 3600_000);
const promo = (extra = {}) => db('promotions').insert({
  title: 'Nearby deal', offer_type: 'percentage', percent_off: 10, redemption_method: 'automatic', visibility: 'nearby',
  starts_at: hours(-1), ends_at: hours(24), ...extra,
}).then(([id]) => id);
const nearby = (headers, point) => request(app).post('/api/v1/promotions/nearby').set(headers).send(point);
const quote = (headers, extra = {}) => request(app).post('/api/v1/orders/quote').set(headers)
  .send({ orderType: 'takeout', items: [{ productId: latte, quantity: 2 }], ...extra });

describe('distance', () => {
  it('measures metres between two points', () => {
    expect(Math.round(distanceMeters(SHOP, at(100)))).toBe(100);
    expect(distanceMeters(SHOP, SHOP)).toBe(0);
  });
});

describe('POST /promotions/nearby', () => {
  it('needs a customer login and a valid position', async () => {
    expect((await nearby({}, SHOP)).status).toBe(401);
    expect((await nearby((await loginAs('staff')).headers, SHOP)).status).toBe(403);
    const customer = await loginAs('customer');
    expect((await nearby(customer.headers, { latitude: 200, longitude: 0 })).status).toBe(400);
    expect((await nearby(customer.headers, { ...SHOP, accuracy: 5 })).status).toBe(400);
  });

  it('shows nearby offers inside 200 m and nothing outside', async () => {
    const customer = await loginAs('customer');
    await promo();
    await promo({ title: 'Everywhere', visibility: 'general' });
    await promo({ title: 'Over', visibility: 'nearby', starts_at: hours(-9), ends_at: hours(-1) });
    await promo({ title: 'Paused', is_active: false });
    const inside = await nearby(customer.headers, at(150));
    expect(inside.body.data.isNearby).toBe(true);
    expect(inside.body.data.promotions.map((p) => p.title)).toEqual(['Nearby deal']);
    const outside = await nearby(customer.headers, at(250));
    expect(outside.body.data).toEqual({ isNearby: false, promotions: [] });
  });

  it('shows nothing until the owner has set the shop location', async () => {
    const customer = await loginAs('customer');
    await promo();
    await db('business_settings').where({ id: 1 }).update({ latitude: null, longitude: null });
    expect((await nearby(customer.headers, SHOP)).body.data.isNearby).toBe(false);
  });

  it('shows only offers the customer\'s audience can use', async () => {
    const customer = await loginAs('customer');
    await promo({ title: 'Loyal only', audience: 'loyal', loyal_min_orders: 5 });
    await promo({ title: 'For new', audience: 'new' });
    expect((await nearby(customer.headers, SHOP)).body.data.promotions.map((p) => p.title)).toEqual(['For new']);
  });

  it('keeps nearby offers off the public list', async () => {
    await promo();
    expect((await request(app).get('/api/v1/promotions')).body.data).toHaveLength(0);
  });
});

describe('redeeming a nearby offer', () => {
  it('applies only when the quote carries a position inside the geofence', async () => {
    const customer = await loginAs('customer');
    const id = await promo();
    expect((await quote(customer.headers)).body.data.promotion).toBeNull();
    expect((await quote(customer.headers, { location: at(300) })).body.data.promotion).toBeNull();
    const near = await quote(customer.headers, { location: at(50) });
    expect(near.body.data.promotion.id).toBe(id);
    expect(near.body.data.discountCentavos).toBe(2400);
  });

  it('refuses a nearby promo code from far away, accepts it nearby', async () => {
    const customer = await loginAs('customer');
    await promo({ redemption_method: 'code', code: 'NEARBY10' });
    const far = await quote(customer.headers, { promoCode: 'NEARBY10', location: at(500) });
    expect(far.status).toBe(422);
    expect(far.body.error.code).toBe('PROMO_NOT_NEARBY');
    expect((await quote(customer.headers, { promoCode: 'NEARBY10' })).body.error.code).toBe('PROMO_NOT_NEARBY');
    expect((await quote(customer.headers, { promoCode: 'NEARBY10', location: at(80) })).status).toBe(200);
  });

  it('is checked again at checkout and records the usage', async () => {
    const customer = await loginAs('customer');
    await promo();
    const send = (location) => request(app).post('/api/v1/orders').set(customer.headers).send({
      orderType: 'takeout', clientRequestId: randomUUID(), items: [{ productId: latte, quantity: 2 }], location,
    });
    expect((await send(at(900))).body.data.discountCentavos).toBe(0);
    const ok = await send(at(10));
    expect(ok.body.data).toMatchObject({ discountCentavos: 2400, promotion: { title: 'Nearby deal' } });
    expect(JSON.stringify(ok.body)).not.toContain(String(SHOP.latitude));
  });
});
