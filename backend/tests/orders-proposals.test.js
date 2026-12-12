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

let latte;
async function clean() {
  await db('audit_logs').del();
  await db('reward_redemptions').del();
  await db('points_transactions').del();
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
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const place = async (headers, scheduledFor = inHours(48)) => (await request(app).post('/api/v1/orders').set(headers).send({
  orderType: 'takeout', clientRequestId: randomUUID(), scheduledFor, items: [{ productId: latte, quantity: 1 }],
})).body.data;
const propose = (headers, id, body) => request(app).post(`/api/v1/queue/orders/${id}/propose-time`).set(headers).send(body);
const answer = (headers, id, action, body = {}) => request(app).post(`/api/v1/orders/${id}/time-proposal/${action}`).set(headers).send(body);

async function setup() {
  const staff = await loginAs('staff');
  const customer = await loginAs('customer');
  return { staff, customer, order: await place(customer) };
}

describe('staff suggest another time', () => {
  it('keeps the order Pending and shows the offer to staff and customer', async () => {
    const { staff, customer, order } = await setup();
    const proposedFor = inHours(50);
    const res = await propose(staff, order.id, { proposedFor, note: 'We are full then' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'pending', timeProposal: { proposedFor, note: 'We are full then' } });
    expect(res.body.data.scheduledFor).toBe(order.scheduledFor); // unchanged until accepted
    const mine = await request(app).get(`/api/v1/orders/${order.id}`).set(customer);
    expect(mine.body.data.timeProposal.proposedFor).toBe(proposedFor);
    expect(await db('audit_logs').where({ action: 'order.time_proposed' })).toHaveLength(1);
  });

  it('applies the schedule rules to the suggested time', async () => {
    const { staff, order } = await setup();
    expect((await propose(staff, order.id, { proposedFor: inHours(0.1) })).body.error.code).toBe('SCHEDULE_TOO_SOON');
    expect((await propose(staff, order.id, { proposedFor: inHours(24 * 9) })).body.error.code).toBe('SCHEDULE_TOO_FAR');
    await db('operating_hours').update({ is_open: false, open_time: null, close_time: null });
    expect((await propose(staff, order.id, { proposedFor: inHours(50) })).body.error.code).toBe('SHOP_CLOSED');
    expect((await propose(staff, order.id, { proposedFor: 'soon' })).status).toBe(400);
  });

  it('is only for Pending scheduled orders, staff only', async () => {
    const { staff, customer, order } = await setup();
    expect((await propose(customer, order.id, { proposedFor: inHours(50) })).status).toBe(403);
    expect((await propose(staff, 999999, { proposedFor: inHours(50) })).status).toBe(404);
    const immediate = (await request(app).post('/api/v1/orders').set(customer).send({
      orderType: 'takeout', clientRequestId: randomUUID(), items: [{ productId: latte, quantity: 1 }],
    })).body.data;
    expect((await propose(staff, immediate.id, { proposedFor: inHours(50) })).body.error.code).toBe('PROPOSAL_NOT_ALLOWED');
    await request(app).post(`/api/v1/queue/orders/${order.id}/status`).set(staff).send({ expectedStatus: 'pending', status: 'confirmed' });
    expect((await propose(staff, order.id, { proposedFor: inHours(50) })).body.error.code).toBe('PROPOSAL_NOT_ALLOWED');
  });

  it('a newer suggestion replaces the older one', async () => {
    const { staff, order } = await setup();
    await propose(staff, order.id, { proposedFor: inHours(50) });
    const second = inHours(52);
    const res = await propose(staff, order.id, { proposedFor: second });
    expect(res.body.data.timeProposal.proposedFor).toBe(second);
    expect((await db('order_time_proposals').where({ status: 'superseded' }))).toHaveLength(1);
    expect((await db('order_time_proposals').where({ status: 'open' }))).toHaveLength(1);
  });
});

describe('customer answers', () => {
  it('accepting moves the order to the new time and confirms it', async () => {
    const { staff, customer, order } = await setup();
    const proposedFor = inHours(50);
    await propose(staff, order.id, { proposedFor });
    const res = await answer(customer, order.id, 'accept');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'confirmed', scheduledFor: proposedFor, timeProposal: null });
    const last = (await db('order_status_history').where({ order_id: order.id }).orderBy('id')).at(-1);
    expect(last).toMatchObject({ to_status: 'confirmed', actor_role: 'customer' });
  });

  it('declining leaves the order Pending at its old time, and can ask for another time', async () => {
    const { staff, customer, order } = await setup();
    await propose(staff, order.id, { proposedFor: inHours(50) });
    let res = await answer(customer, order.id, 'decline');
    expect(res.body.data).toMatchObject({ status: 'pending', scheduledFor: order.scheduledFor, timeProposal: null });

    await propose(staff, order.id, { proposedFor: inHours(51) });
    const requestedFor = inHours(60);
    res = await answer(customer, order.id, 'decline', { requestedFor });
    expect(res.body.data).toMatchObject({ status: 'pending', scheduledFor: requestedFor });
    // staff can answer with another suggestion (rule 11)
    expect((await propose(staff, order.id, { proposedFor: inHours(61) })).status).toBe(200);
  });

  it('refuses a requested time that breaks the rules, and keeps the offer open', async () => {
    const { staff, customer, order } = await setup();
    await propose(staff, order.id, { proposedFor: inHours(50) });
    expect((await answer(customer, order.id, 'decline', { requestedFor: inHours(0.1) })).body.error.code).toBe('SCHEDULE_TOO_SOON');
    expect((await db('order_time_proposals').where({ status: 'open' }))).toHaveLength(1);
  });

  it('does nothing when there is no open offer, or the order is someone else\'s', async () => {
    const { staff, customer, order } = await setup();
    expect((await answer(customer, order.id, 'accept')).body.error.code).toBe('NO_OPEN_PROPOSAL');
    expect((await answer(customer, order.id, 'decline')).body.error.code).toBe('NO_OPEN_PROPOSAL');
    await propose(staff, order.id, { proposedFor: inHours(50) });
    const other = await loginAs('customer', 'other@example.com');
    expect((await answer(other, order.id, 'accept')).status).toBe(404);
  });

  it('the order stays Pending if the customer never answers, and an expired offer cannot be accepted', async () => {
    const { staff, customer, order } = await setup();
    await propose(staff, order.id, { proposedFor: inHours(50) });
    expect((await request(app).get(`/api/v1/orders/${order.id}`).set(customer)).body.data.status).toBe('pending');
    await db('order_time_proposals').update({ proposed_for: new Date(Date.now() + 60_000) }); // now only 1 minute away
    expect((await answer(customer, order.id, 'accept')).body.error.code).toBe('SCHEDULE_TOO_SOON');
    expect((await request(app).get(`/api/v1/orders/${order.id}`).set(customer)).body.data.status).toBe('pending');
  });

  it('a cancel and an accept at the same moment cannot both win', async () => {
    const { staff, customer, order } = await setup();
    await propose(staff, order.id, { proposedFor: inHours(50) });
    const [a, b] = await Promise.all([
      answer(customer, order.id, 'accept'),
      request(app).post(`/api/v1/orders/${order.id}/cancel`).set(customer),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });
});
