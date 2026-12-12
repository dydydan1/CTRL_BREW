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

let reward;
async function clean() {
  await db('audit_logs').del();
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('rewards').del();
  await db('refresh_tokens').del();
  await db('users').del();
}
beforeEach(async () => {
  await clean();
  [reward] = await db('rewards').insert({ name: 'Free latte', required_points: 50 });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const givePoints = (user, points) => db('points_transactions').insert({ user_id: user.id, type: 'adjust', points, note: 'test' });
const choose = (customer, rewardId = reward) => request(app).post('/api/v1/loyalty/redemptions').set(customer.headers).send({ rewardId });
const scan = (staff, token) => request(app).post('/api/v1/redemptions/scan').set(staff?.headers ?? {}).send({ token });
const balance = async (customer) => (await request(app).get('/api/v1/loyalty').set(customer.headers)).body.data.balance;

describe('choosing a reward', () => {
  it('gives a QR token and holds the points without spending them', async () => {
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    const res = await choose(customer);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ rewardName: 'Free latte', points: 50, status: 'active' });
    expect(res.body.data.qrToken).toMatch(/^\d+\.[\w-]{43}$/);
    const hours = (new Date(res.body.data.expiresAt) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
    expect(await balance(customer)).toBe(60); // not spent yet
  });

  it('refuses when points are short, counting points already held by other codes', async () => {
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    expect((await choose(customer)).status).toBe(201);
    const second = await choose(customer); // 60 - 50 held = 10 free
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('NOT_ENOUGH_POINTS');
  });

  it('cannot overspend with simultaneous requests', async () => {
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    const results = await Promise.all([choose(customer), choose(customer), choose(customer)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it('refuses an unavailable or unknown reward and a customer with no points', async () => {
    const customer = await loginAs('customer');
    await givePoints(customer, 100);
    await db('rewards').where({ id: reward }).update({ is_available: false });
    expect((await choose(customer)).body.error.code).toBe('REWARD_UNAVAILABLE');
    expect((await choose(customer, 999999)).body.error.code).toBe('REWARD_UNAVAILABLE');
    await db('rewards').where({ id: reward }).update({ is_available: true });
    const poor = await loginAs('customer', 'poor@example.com');
    expect((await choose(poor)).body.error.code).toBe('NOT_ENOUGH_POINTS');
    expect((await request(app).post('/api/v1/loyalty/redemptions').set(poor.headers).send({ rewardId: 'x' })).status).toBe(400);
  });

  it('needs a customer login', async () => {
    expect((await request(app).post('/api/v1/loyalty/redemptions').send({ rewardId: reward })).status).toBe(401);
    expect((await choose(await loginAs('staff'))).status).toBe(403);
  });
});

describe('scanning the QR code', () => {
  it('records the redemption and deducts the points once', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    const { qrToken, id } = (await choose(customer)).body.data;
    const res = await scan(staff, qrToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ rewardName: 'Free latte', customerName: 'Test customer', points: 50 });
    expect(await balance(customer)).toBe(10);

    const mine = (await request(app).get(`/api/v1/loyalty/redemptions/${id}`).set(customer.headers)).body.data;
    expect(mine.status).toBe('redeemed');
    expect(mine).not.toHaveProperty('qrToken');
    const row = await db('reward_redemptions').where({ id }).first();
    expect(row).toMatchObject({ status: 'redeemed', redeemed_by: staff.id });
    expect(await db('audit_logs').where({ action: 'reward.redeemed' })).toHaveLength(1);
    const history = (await request(app).get('/api/v1/loyalty/transactions').set(customer.headers)).body.data;
    expect(history[0]).toMatchObject({ type: 'redeem', points: -50 });
    expect((await request(app).get('/api/v1/loyalty').set(customer.headers)).body.data).toMatchObject({ pointsRedeemed: 50 });
  });

  it('cannot be reused, even when scanned twice at the same moment', async () => {
    const staff = await loginAs('staff');
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    const { qrToken } = (await choose(customer)).body.data;
    const [a, b] = await Promise.all([scan(staff, qrToken), scan(owner, qrToken)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((a.status === 409 ? a : b).body.error.code).toBe('REDEMPTION_ALREADY_USED');
    expect(await balance(customer)).toBe(10); // deducted once
    expect((await scan(staff, qrToken)).body.error.code).toBe('REDEMPTION_ALREADY_USED');
  });

  it('refuses codes that are made up, altered or malformed', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    const { qrToken } = (await choose(customer)).body.data;
    const [id, sig] = qrToken.split('.');
    for (const bad of ['', 'hello', `${id}.${'A'.repeat(43)}`, `${Number(id) + 1}.${sig}`, `${id}.${sig.slice(0, -1)}x`]) {
      const res = await scan(staff, bad);
      expect(res.status === 404 || res.status === 400).toBe(true);
    }
    expect(await balance(customer)).toBe(60);
  });

  it('refuses an expired code and takes the hold away', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    const { qrToken, id } = (await choose(customer)).body.data;
    await db('reward_redemptions').where({ id }).update({ expires_at: new Date(Date.now() - 1000) });
    expect((await scan(staff, qrToken)).body.error.code).toBe('REDEMPTION_EXPIRED');
    expect(await balance(customer)).toBe(60);
    expect((await request(app).get(`/api/v1/loyalty/redemptions/${id}`).set(customer.headers)).body.data.status).toBe('expired');
    expect((await choose(customer)).status).toBe(201); // points are free again
  });

  it('is for staff and owner only', async () => {
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    const { qrToken } = (await choose(customer)).body.data;
    expect((await scan(null, qrToken)).status).toBe(401);
    expect((await scan(customer, qrToken)).status).toBe(403);
    expect((await scan(await loginAs('owner'), qrToken)).status).toBe(200);
  });

  it('refuses if the points are gone by the time of the scan', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    const { qrToken } = (await choose(customer)).body.data;
    await givePoints(customer, -40);
    expect((await scan(staff, qrToken)).body.error.code).toBe('NOT_ENOUGH_POINTS');
  });
});

describe('cancelling and listing', () => {
  it('lets the customer cancel an unused code, freeing the points', async () => {
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    await givePoints(customer, 60);
    const { qrToken, id } = (await choose(customer)).body.data;
    const res = await request(app).post(`/api/v1/loyalty/redemptions/${id}/cancel`).set(customer.headers);
    expect(res.body.data.status).toBe('cancelled');
    expect((await scan(staff, qrToken)).body.error.code).toBe('REDEMPTION_CANCELLED');
    expect((await request(app).post(`/api/v1/loyalty/redemptions/${id}/cancel`).set(customer.headers)).body.error.code).toBe('REDEMPTION_NOT_ACTIVE');
    expect((await choose(customer)).status).toBe(201);
  });

  it('shows only my own redemptions', async () => {
    const a = await loginAs('customer', 'a@example.com');
    const b = await loginAs('customer', 'b@example.com');
    await givePoints(a, 60);
    const { id } = (await choose(a)).body.data;
    const list = await request(app).get('/api/v1/loyalty/redemptions').set(a.headers);
    expect(list.body.data.map((r) => r.id)).toEqual([id]);
    expect(list.body.data[0].qrToken).toBeDefined();
    expect((await request(app).get('/api/v1/loyalty/redemptions').set(b.headers)).body.data).toEqual([]);
    expect((await request(app).get(`/api/v1/loyalty/redemptions/${id}`).set(b.headers)).status).toBe(404);
    expect((await request(app).post(`/api/v1/loyalty/redemptions/${id}/cancel`).set(b.headers)).status).toBe(404);
  });
});
