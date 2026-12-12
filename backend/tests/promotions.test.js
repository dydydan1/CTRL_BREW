import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${role}`, email: `${role}@example.com`, password_hash: passwordHash, email_verified_at: new Date(),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}

async function clean() {
  await db('audit_logs').del();
  await db('promotions').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.destroy();
});

const hours = (n) => new Date(Date.now() + n * 3600_000).toISOString();
const valid = (extra = {}) => ({
  title: '10% off', offerType: 'percentage', percentOff: 10, redemptionMethod: 'automatic', startsAt: hours(-1), endsAt: hours(48), ...extra,
});
const create = (headers, body) => request(app).post('/api/v1/owner/promotions').set(headers).send(body);

describe('who may manage promotions', () => {
  it('is the owner only; the public list needs no login', async () => {
    expect((await request(app).get('/api/v1/owner/promotions')).status).toBe(401);
    expect((await request(app).get('/api/v1/owner/promotions').set(await loginAs('customer'))).status).toBe(403);
    expect((await request(app).get('/api/v1/owner/promotions').set(await loginAs('staff'))).status).toBe(403);
    expect((await request(app).get('/api/v1/owner/promotions').set(await loginAs('owner'))).status).toBe(200);
    expect((await request(app).get('/api/v1/promotions')).status).toBe(200);
  });
});

describe('owner promotions', () => {
  it('creates a promotion with defaults and an audit entry', async () => {
    const owner = await loginAs('owner');
    const res = await create(owner, valid());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      title: '10% off', offerType: 'percentage', percentOff: 10, audience: 'all', visibility: 'general', minPurchaseCentavos: 0, status: 'active', isActive: true,
    });
    expect(await db('audit_logs').where({ action: 'promotion.create' })).toHaveLength(1);
  });

  it('checks the value matches the offer type', async () => {
    const owner = await loginAs('owner');
    expect((await create(owner, valid({ percentOff: undefined }))).status).toBe(422);
    expect((await create(owner, valid({ amountOffCentavos: 500 }))).status).toBe(422);
    expect((await create(owner, valid({ percentOff: 101 }))).status).toBe(400);
    expect((await create(owner, valid({ offerType: 'fixed_amount', percentOff: undefined, amountOffCentavos: 5000 }))).status).toBe(201);
    expect((await create(owner, valid({ offerType: 'free_item', percentOff: undefined, freeProductId: 99999 }))).status).toBe(422);
  });

  it('accepts a free item that is a real product', async () => {
    const owner = await loginAs('owner');
    const [categoryId] = await db('categories').insert({ name: 'Drinks' });
    const [productId] = await db('products').insert({ category_id: categoryId, name: 'Cookie', base_price_centavos: 5000 });
    const res = await create(owner, valid({ offerType: 'free_item', percentOff: undefined, freeProductId: productId }));
    expect(res.status).toBe(201);
    expect(res.body.data.freeProductId).toBe(productId);
  });

  it('needs a code for code promotions, none for automatic, and keeps codes unique', async () => {
    const owner = await loginAs('owner');
    expect((await create(owner, valid({ redemptionMethod: 'code' }))).status).toBe(422);
    expect((await create(owner, valid({ code: 'ABC' }))).status).toBe(422);
    const first = await create(owner, valid({ redemptionMethod: 'code', code: 'welcome10' }));
    expect(first.body.data.code).toBe('WELCOME10');
    const dup = await create(owner, valid({ redemptionMethod: 'code', code: 'WELCOME10' }));
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('PROMO_CODE_TAKEN');
  });

  it('needs an order count for loyal promotions and an end after the start', async () => {
    const owner = await loginAs('owner');
    expect((await create(owner, valid({ audience: 'loyal' }))).status).toBe(422);
    expect((await create(owner, valid({ audience: 'loyal', loyalMinOrders: 10 }))).status).toBe(201);
    expect((await create(owner, valid({ audience: 'new', loyalMinOrders: 10 }))).status).toBe(422);
    expect((await create(owner, valid({ startsAt: hours(5), endsAt: hours(1) }))).status).toBe(422);
  });

  it('shows the schedule status and lets the owner pause and resume', async () => {
    const owner = await loginAs('owner');
    const soon = (await create(owner, valid({ startsAt: hours(2), endsAt: hours(9) }))).body.data;
    const past = (await create(owner, valid({ startsAt: hours(-9), endsAt: hours(-2) }))).body.data;
    expect(soon.status).toBe('scheduled');
    expect(past.status).toBe('expired');
    const live = (await create(owner, valid())).body.data;
    const paused = await request(app).patch(`/api/v1/owner/promotions/${live.id}`).set(owner).send({ isActive: false });
    expect(paused.body.data).toMatchObject({ isActive: false, status: 'paused' });
    const resumed = await request(app).patch(`/api/v1/owner/promotions/${live.id}`).set(owner).send({ isActive: true });
    expect(resumed.body.data.status).toBe('active');
    const log = await db('audit_logs').where({ action: 'promotion.update' }).first();
    expect(log.metadata.isActive).toEqual({ from: true, to: false });
  });

  it('clears the old value when the offer type changes', async () => {
    const owner = await loginAs('owner');
    const { id } = (await create(owner, valid())).body.data;
    const res = await request(app).patch(`/api/v1/owner/promotions/${id}`).set(owner).send({ offerType: 'fixed_amount', amountOffCentavos: 2000 });
    expect(res.body.data).toMatchObject({ offerType: 'fixed_amount', amountOffCentavos: 2000, percentOff: null });
    expect((await request(app).patch(`/api/v1/owner/promotions/${id}`).set(owner).send({})).status).toBe(400);
    expect((await request(app).get('/api/v1/owner/promotions/99999').set(owner)).status).toBe(404);
  });
});

describe('public promotions', () => {
  it('lists only active general promotions and hides codes', async () => {
    const owner = await loginAs('owner');
    await create(owner, valid({ title: 'Running' }));
    await create(owner, valid({ title: 'Code one', redemptionMethod: 'code', code: 'SECRET1', endsAt: hours(5) }));
    await create(owner, valid({ title: 'Paused', isActive: false }));
    await create(owner, valid({ title: 'Later', startsAt: hours(3) }));
    await create(owner, valid({ title: 'Over', startsAt: hours(-9), endsAt: hours(-2) }));
    await create(owner, valid({ title: 'Nearby', visibility: 'nearby' }));
    const res = await request(app).get('/api/v1/promotions');
    expect(res.body.data.map((p) => p.title)).toEqual(['Code one', 'Running']);
    const [codeOne] = res.body.data;
    expect(codeOne).toMatchObject({ requiresCode: true, endingSoon: true });
    expect(codeOne.secondsRemaining).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toContain('SECRET1');
    expect(res.body.data[1].endingSoon).toBe(false);
  });
});
