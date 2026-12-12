import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { AppError } from '../src/utils/AppError.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const TOKEN = 'test-callback-token';

function fakeXendit() {
  const refundCalls = [];
  const state = { paymentStatus: 'SUCCEEDED', refundStatus: 'PENDING', failRefund: false };
  const client = {
    async createPaymentRequest() {
      return { paymentRequestId: 'pr-test-1', status: 'REQUIRES_ACTION', checkoutUrl: 'https://pay.example/1' };
    },
    async getPaymentRequest() {
      return { status: state.paymentStatus, latestPaymentId: 'py-test-1', failureCode: null };
    },
    async createRefund(args) {
      refundCalls.push(args);
      if (state.failRefund) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'down');
      return { refundId: `rfd-test-${refundCalls.length}`, status: state.refundStatus, failureCode: state.refundStatus === 'FAILED' ? 'REFUND_NOT_SUPPORTED' : null };
    },
  };
  return { refundCalls, state, config: { client, webhookToken: TOKEN, successUrl: 'app://paid', failureUrl: 'app://failed' } };
}

let fake; let app;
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

let latte;
async function clean() {
  await db('audit_logs').del();
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('refunds').del();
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
  fake = fakeXendit();
  app = createApp({ db, mailer: { async send() {} }, xendit: fake.config });
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 10000 });
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const post = (user, path, body = {}) => request(app).post(`/api/v1/payments${path}`).set(user?.headers ?? {}).send(body);
const webhook = (body) => request(app).post('/api/v1/payments/webhooks/xendit').set('x-callback-token', TOKEN).send(body);

// A confirmed order paid online (or in cash). Returns everything a test needs.
async function paidOrder(kind = 'online') {
  const staff = await loginAs('staff');
  const owner = await loginAs('owner');
  const customer = await loginAs('customer');
  const order = (await request(app).post('/api/v1/orders').set(customer.headers).send({
    orderType: 'takeout', clientRequestId: randomUUID(), items: [{ productId: latte, quantity: 1 }],
  })).body.data;
  await request(app).post(`/api/v1/queue/orders/${order.id}/status`).set(staff.headers).send({ expectedStatus: 'pending', status: 'confirmed' });
  let paymentId;
  if (kind === 'cash') {
    paymentId = (await post(staff, `/orders/${order.id}/cash`)).body.data.id;
  } else {
    paymentId = (await post(customer, `/orders/${order.id}/online`, { method: 'gcash' })).body.data.paymentId;
    await webhook({ event: 'payment.capture', data: { reference_id: `pay-${paymentId}`, payment_id: 'py-test-1' } });
  }
  return { staff, owner, customer, order, paymentId };
}
const createRefund = (owner, paymentId, extra = {}) => post(owner, '/refunds', { paymentId, reason: 'requested_by_customer', ...extra });
const orderPaymentStatus = async (id) => (await db('orders').where({ id }).first()).payment_status;

describe('refund access', () => {
  it('is for the owner only', async () => {
    const { staff, owner, customer, paymentId } = await paidOrder();
    expect((await post(null, '/refunds', { paymentId, reason: 'other' })).status).toBe(401);
    expect((await createRefund(customer, paymentId)).status).toBe(403);
    expect((await createRefund(staff, paymentId)).status).toBe(403);
    expect((await request(app).get('/api/v1/payments/refunds').set(staff.headers)).status).toBe(403);
    expect((await createRefund(owner, paymentId)).status).toBe(201);
  });
});

describe('creating a refund', () => {
  it('defaults to the full amount and starts as Pending Refund; the order stays Paid', async () => {
    const { owner, order, paymentId } = await paidOrder();
    const res = await createRefund(owner, paymentId, { note: 'Spilled' });
    expect(res.body.data).toMatchObject({ amountCentavos: 10000, status: 'pending_refund', reason: 'requested_by_customer', note: 'Spilled' });
    expect(await orderPaymentStatus(order.id)).toBe('paid');
  });

  it('refuses unpaid payments, too much money, and the same money twice', async () => {
    const { owner, paymentId } = await paidOrder();
    expect((await createRefund(owner, 999999)).status).toBe(404);
    expect((await createRefund(owner, paymentId, { amountCentavos: 10001 })).body.error.code).toBe('REFUND_AMOUNT_TOO_HIGH');
    expect((await createRefund(owner, paymentId, { amountCentavos: 6000 })).status).toBe(201);
    expect((await createRefund(owner, paymentId, { amountCentavos: 4001 })).body.error.code).toBe('REFUND_AMOUNT_TOO_HIGH');
    expect((await createRefund(owner, paymentId)).body.data.amountCentavos).toBe(4000); // the rest
    expect((await createRefund(owner, paymentId)).body.error.code).toBe('REFUND_AMOUNT_TOO_HIGH');
    await db('payments').where({ id: paymentId }).update({ status: 'failed' });
    expect((await createRefund(owner, paymentId, { amountCentavos: 1 })).body.error.code).toBe('PAYMENT_NOT_REFUNDABLE');
  });

  it('validates the request', async () => {
    const { owner, paymentId } = await paidOrder();
    expect((await post(owner, '/refunds', { paymentId, reason: 'because' })).status).toBe(400);
    expect((await post(owner, '/refunds', { paymentId, reason: 'other', amountCentavos: 0 })).status).toBe(400);
  });
});

describe('online refunds through Xendit', () => {
  it('sends Xendit the payment id and stays Processing until Xendit confirms', async () => {
    const { owner, order, paymentId } = await paidOrder();
    const refund = (await createRefund(owner, paymentId, { amountCentavos: 4000 })).body.data;
    const res = await post(owner, `/refunds/${refund.id}/process`);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('processing');
    expect(fake.refundCalls[0]).toEqual({ referenceId: `rf-${refund.id}`, paymentId: 'py-test-1', amountCentavos: 4000, reason: 'REQUESTED_BY_CUSTOMER' });
    expect(await orderPaymentStatus(order.id)).toBe('paid');

    await webhook({ event: 'refund.succeeded', data: { refund_id: 'rfd-test-1', reference_id: `rf-${refund.id}`, status: 'SUCCEEDED' } });
    const done = (await request(app).get(`/api/v1/payments/refunds/${refund.id}`).set(owner.headers)).body.data;
    expect(done.status).toBe('refunded');
    expect(done.refundedAt).not.toBeNull();
    expect(await orderPaymentStatus(order.id)).toBe('partially_refunded');
  });

  it('a full refund makes the order Refunded', async () => {
    const { owner, order, paymentId } = await paidOrder();
    const refund = (await createRefund(owner, paymentId)).body.data;
    fake.state.refundStatus = 'SUCCEEDED'; // Xendit confirms in its reply
    expect((await post(owner, `/refunds/${refund.id}/process`)).body.data.status).toBe('refunded');
    expect(await orderPaymentStatus(order.id)).toBe('refunded');
  });

  it('records a failed refund and does not mark it Refunded', async () => {
    const { owner, order, paymentId } = await paidOrder();
    const refund = (await createRefund(owner, paymentId)).body.data;
    fake.state.refundStatus = 'FAILED';
    expect((await post(owner, `/refunds/${refund.id}/process`)).body.data).toMatchObject({ status: 'failed', failureCode: 'REFUND_NOT_SUPPORTED' });
    expect(await orderPaymentStatus(order.id)).toBe('paid');
    // the money is free to be refunded again
    expect((await createRefund(owner, paymentId)).status).toBe(201);
  });

  it('a failed webhook marks a Processing refund Failed; repeats change nothing', async () => {
    const { owner, paymentId } = await paidOrder();
    const refund = (await createRefund(owner, paymentId)).body.data;
    await post(owner, `/refunds/${refund.id}/process`);
    const event = { event: 'refund.failed', data: { reference_id: `rf-${refund.id}`, failure_code: 'REFUND_NOT_SUPPORTED' } };
    expect((await webhook(event)).status).toBe(200);
    expect((await webhook(event)).status).toBe(200);
    expect((await db('refunds').first())).toMatchObject({ status: 'failed', failure_code: 'REFUND_NOT_SUPPORTED' });
    expect(await db('audit_logs').where({ action: 'refund.failed' })).toHaveLength(1);
  });

  it('returns to Pending Refund when Xendit cannot be reached, so it can be retried', async () => {
    const { owner, paymentId } = await paidOrder();
    const refund = (await createRefund(owner, paymentId)).body.data;
    fake.state.failRefund = true;
    expect((await post(owner, `/refunds/${refund.id}/process`)).status).toBe(502);
    expect((await db('refunds').first()).status).toBe('pending_refund');
    fake.state.failRefund = false;
    expect((await post(owner, `/refunds/${refund.id}/process`)).status).toBe(200);
    // the retry reuses the same reference id, so Xendit can refuse a duplicate
    expect(fake.refundCalls.map((c) => c.referenceId)).toEqual([`rf-${refund.id}`, `rf-${refund.id}`]);
  });

  it('cannot be processed twice, even at the same moment', async () => {
    const { owner, paymentId } = await paidOrder();
    const refund = (await createRefund(owner, paymentId)).body.data;
    const [a, b] = await Promise.all([post(owner, `/refunds/${refund.id}/process`), post(owner, `/refunds/${refund.id}/process`)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(fake.refundCalls).toHaveLength(1);
  });

  it('ignores refund webhooks for unknown references', async () => {
    expect((await webhook({ event: 'refund.succeeded', data: { reference_id: 'other-123' } })).status).toBe(200);
    expect((await webhook({ event: 'refund.succeeded', data: { reference_id: 'rf-999999' } })).status).toBe(200);
  });
});

describe('cash refunds', () => {
  it('are completed by the owner after the cash is handed back, never through Xendit', async () => {
    const { owner, order, paymentId } = await paidOrder('cash');
    const refund = (await createRefund(owner, paymentId)).body.data;
    expect((await post(owner, `/refunds/${refund.id}/process`)).body.error.code).toBe('REFUND_IS_MANUAL');
    const res = await post(owner, `/refunds/${refund.id}/complete-cash`);
    expect(res.body.data.status).toBe('refunded');
    expect(await orderPaymentStatus(order.id)).toBe('refunded');
    expect(fake.refundCalls).toHaveLength(0);
    expect((await post(owner, `/refunds/${refund.id}/complete-cash`)).body.error.code).toBe('REFUND_NOT_PENDING');
  });

  it('cannot use complete-cash for an online payment', async () => {
    const { owner, paymentId } = await paidOrder();
    const refund = (await createRefund(owner, paymentId)).body.data;
    expect((await post(owner, `/refunds/${refund.id}/complete-cash`)).body.error.code).toBe('REFUND_IS_ONLINE');
  });
});

describe('listing refunds', () => {
  it('lists and filters by status', async () => {
    const { owner, paymentId } = await paidOrder();
    await createRefund(owner, paymentId, { amountCentavos: 1000 });
    const all = await request(app).get('/api/v1/payments/refunds').set(owner.headers);
    expect(all.body.data).toHaveLength(1);
    expect((await request(app).get('/api/v1/payments/refunds?status=refunded').set(owner.headers)).body.data).toEqual([]);
    expect((await request(app).get('/api/v1/payments/refunds?status=nope').set(owner.headers)).status).toBe(400);
    expect((await request(app).get('/api/v1/payments/refunds/999999').set(owner.headers)).status).toBe(404);
  });
});
