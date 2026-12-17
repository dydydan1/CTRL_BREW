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

async function addUser(role, email) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({ role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date() });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  return id;
}
async function loginAs(role, email = `${role}@example.com`) {
  const id = await addUser(role, email);
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}
async function clean() {
  await db('audit_logs').del();
  await db('notifications').del();
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('refunds').del();
  await db('payments').del();
  await db('order_status_history').del();
  await db('orders').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => { await clean(); await db.destroy(); });

// A completed, cash-paid order that has already earned its 5 points.
async function paidOrder(userId, total = 10000) {
  const [orderId] = await db('orders').insert({
    order_number: `T-${randomUUID().slice(0, 6)}`, user_id: userId, customer_name: 'x', order_type: 'takeout', status: 'completed', payment_status: 'paid',
    subtotal_centavos: total, total_centavos: total, client_request_id: randomUUID(),
  });
  const [paymentId] = await db('payments').insert({ order_id: orderId, method: 'cash', status: 'paid', amount_centavos: total, paid_at: new Date() });
  await db('points_transactions').insert({ user_id: userId, type: 'earn', points: 5, order_id: orderId, note: 'earned' });
  return { orderId, paymentId };
}
const refund = async (owner, paymentId, amountCentavos) => {
  const made = await request(app).post('/api/v1/payments/refunds').set(owner.headers).send({ paymentId, reason: 'other', ...(amountCentavos ? { amountCentavos } : {}) });
  expect(made.status).toBe(201);
  const done = await request(app).post(`/api/v1/payments/refunds/${made.body.data.id}/complete-cash`).set(owner.headers).send({});
  expect(done.status).toBe(200);
};
const balance = async (customer) => (await request(app).get('/api/v1/loyalty').set(customer.headers)).body.data.balance;

describe('the balance everywhere is the ledger', () => {
  it('shows earned points on the account and on the owner customer view', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    await paidOrder(customer.id);
    expect((await request(app).get('/api/v1/users/me').set(customer.headers)).body.data.user.customer.pointsBalance).toBe(5);
    expect((await request(app).get(`/api/v1/owner/customers/${customer.id}`).set(owner.headers)).body.data.pointsBalance).toBe(5);
    expect((await request(app).get(`/api/v1/owner/customers/${customer.id}/loyalty`).set(owner.headers)).body.data.balance).toBe(5);
    expect((await request(app).get('/api/v1/owner/customers').set(owner.headers)).body.data.items[0].pointsBalance).toBe(5);
  });
});

describe('refunds and points', () => {
  it('a full refund takes the points back once; a partial refund keeps them', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    const { paymentId } = await paidOrder(customer.id);
    await refund(owner, paymentId, 4000);
    expect(await balance(customer)).toBe(5);
    await refund(owner, paymentId); // the rest: now fully refunded
    expect(await balance(customer)).toBe(0);
    const history = (await request(app).get('/api/v1/loyalty/transactions').set(customer.headers)).body.data;
    expect(JSON.stringify(history)).toContain('reverse');
    expect(await db('points_transactions').where({ type: 'reverse' })).toHaveLength(1);
    expect(JSON.stringify(await db('audit_logs').where({ action: 'refund.refunded' }).pluck('metadata'))).toContain('"pointsTakenBack":5');
  });

  it('never takes more than the customer still has', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    const { paymentId } = await paidOrder(customer.id);
    await db('points_transactions').insert({ user_id: customer.id, type: 'redeem', points: -3, note: 'spent' }); // 2 left
    await refund(owner, paymentId);
    expect(await balance(customer)).toBe(0);
    expect(await db('points_transactions').where({ type: 'reverse' }).first('points')).toMatchObject({ points: -2 });
  });

  it('does nothing when the order never earned points', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    const { paymentId } = await paidOrder(customer.id);
    await db('points_transactions').where({ type: 'earn' }).del();
    await refund(owner, paymentId);
    expect(await db('points_transactions')).toHaveLength(0);
  });
});

describe('manual points adjustment', () => {
  const adjust = (user, id, body) => request(app).post(`/api/v1/owner/customers/${id}/points`).set(user?.headers ?? {}).send(body);

  it('is for the owner only', async () => {
    const customer = await loginAs('customer');
    const staff = await loginAs('staff');
    expect((await adjust(null, customer.id, { points: 5, reason: 'x' })).status).toBe(401);
    expect((await adjust(customer, customer.id, { points: 5, reason: 'x' })).status).toBe(403);
    expect((await adjust(staff, customer.id, { points: 5, reason: 'x' })).status).toBe(403);
  });

  it('adds and removes points with a reason, keeps a record and never goes below zero', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    expect((await adjust(owner, customer.id, { points: 10, reason: 'Birthday gift' })).body.data.balance).toBe(10);
    expect((await adjust(owner, customer.id, { points: -4, reason: 'Counting mistake' })).body.data.balance).toBe(6);
    const tooMuch = await adjust(owner, customer.id, { points: -7, reason: 'Too much' });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.code).toBe('NOT_ENOUGH_POINTS');
    expect(await balance(customer)).toBe(6);
    const history = (await request(app).get(`/api/v1/owner/customers/${customer.id}/loyalty`).set(owner.headers)).body.data.items;
    expect(history.map((t) => [t.type, t.points, t.note])).toEqual([['adjust', -4, 'Counting mistake'], ['adjust', 10, 'Birthday gift']]);
    expect(await db('audit_logs').where({ action: 'customer.points_adjust' })).toHaveLength(2);
  });

  it('refuses 0, huge amounts, a missing reason, unknown fields and non-customers', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    for (const body of [{ points: 0, reason: 'x' }, { points: 1001, reason: 'x' }, { points: 1.5, reason: 'x' }, { points: 5 }, { points: 5, reason: 'x', userId: 1 }]) {
      expect((await adjust(owner, customer.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await adjust(owner, owner.id, { points: 5, reason: 'x' })).status).toBe(404);
  });
});

describe('the customer is told', () => {
  const inbox = (customer) => db('notifications').where({ user_id: customer.id }).orderBy('id').select('category', 'title', 'body');

  it('when points are taken back for a full refund, but not for a partial one', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    const { paymentId } = await paidOrder(customer.id);
    await refund(owner, paymentId, 4000);
    expect((await inbox(customer)).filter((n) => n.title === 'Points taken back')).toHaveLength(0);
    await refund(owner, paymentId);
    const told = (await inbox(customer)).filter((n) => n.title === 'Points taken back');
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ category: 'loyalty' });
    expect(told[0].body).toMatch(/^5 points were taken back because order T-/);
  });

  it('when the owner adds or removes points, with the reason, in the customer\'s language', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer');
    await request(app).post(`/api/v1/owner/customers/${customer.id}/points`).set(owner.headers).send({ points: 10, reason: 'Birthday gift' });
    await request(app).post(`/api/v1/owner/customers/${customer.id}/points`).set(owner.headers).send({ points: -4, reason: 'Counting mistake' });
    let list = await inbox(customer);
    expect(list.map((n) => n.body)).toEqual(['10 points were added to your account. Reason: Birthday gift', '4 points were removed from your account. Reason: Counting mistake']);
    await db('users').where({ id: customer.id }).update({ preferred_language: 'fil' });
    await request(app).post(`/api/v1/owner/customers/${customer.id}/points`).set(owner.headers).send({ points: 1, reason: 'Salamat' });
    list = await inbox(customer);
    expect(list.at(-1).body).toBe('Nadagdagan ng 1 points ang account mo. Dahilan: Salamat');
    const refused = await request(app).post(`/api/v1/owner/customers/${customer.id}/points`).set(owner.headers).send({ points: -500, reason: 'Too much' });
    expect(refused.status).toBe(409);
    expect(await inbox(customer)).toHaveLength(3); // a refused change tells nobody
  });
});
