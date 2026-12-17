import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { createXenditClient } from '../src/services/xendit.js';
import { AppError } from '../src/utils/AppError.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const TOKEN = 'test-callback-token';

// A stand-in for Xendit: records what we send and answers with a status we choose.
function fakeXendit() {
  const calls = [];
  const state = { status: 'REQUIRES_ACTION', fail: false, counter: 0 };
  const client = {
    async createPaymentRequest(args) {
      calls.push(args);
      if (state.fail) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'down');
      state.counter += 1;
      return { paymentRequestId: `pr-test-${state.counter}`, status: 'REQUIRES_ACTION', checkoutUrl: `https://pay.example/${state.counter}` };
    },
    async getPaymentRequest() {
      return { status: state.status, latestPaymentId: 'py-test-1', failureCode: null };
    },
  };
  return { calls, state, config: { client, webhookToken: TOKEN, successUrl: 'app://paid', failureUrl: 'app://failed' } };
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
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12050 });
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const place = async (customer) => (await request(app).post('/api/v1/orders').set(customer.headers).send({
  orderType: 'takeout', clientRequestId: randomUUID(), items: [{ productId: latte, quantity: 1 }],
})).body.data;
const move = (staff, id, from, to) => request(app).post(`/api/v1/queue/orders/${id}/status`).set(staff.headers).send({ expectedStatus: from, status: to });
const pay = (customer, id, method = 'gcash') => request(app).post(`/api/v1/payments/orders/${id}/online`).set(customer?.headers ?? {}).send({ method });
const webhook = (body, token = TOKEN) => request(app).post('/api/v1/payments/webhooks/xendit').set('x-callback-token', token ?? '').send(body);

async function confirmedOrder() {
  const staff = await loginAs('staff');
  const customer = await loginAs('customer');
  const order = await place(customer);
  await move(staff, order.id, 'pending', 'confirmed');
  return { staff, customer, order };
}
const hook = (paymentId, extra = {}) => ({ event: 'payment.capture', data: { reference_id: `pay-${paymentId}`, payment_id: 'py-test-1', ...extra } });

describe('starting an online payment', () => {
  it('gives a pay link once the order is confirmed, and sends the right request to Xendit', async () => {
    const { customer, order } = await confirmedOrder();
    const res = await pay(customer, order.id, 'maya');
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ method: 'maya', status: 'pending', amountCentavos: 12050, checkoutUrl: 'https://pay.example/1' });
    expect(fake.calls[0]).toMatchObject({
      referenceId: `pay-${res.body.data.paymentId}`, amountCentavos: 12050, channelCode: 'PAYMAYA', successUrl: 'app://paid', failureUrl: 'app://failed',
    });
    const row = await db('payments').where({ id: res.body.data.paymentId }).first();
    expect(row).toMatchObject({ provider: 'xendit', provider_reference: 'pr-test-1', status: 'pending' });
  });

  it('refuses a Pending order and someone else\'s order, and needs a customer login', async () => {
    const customer = await loginAs('customer');
    const order = await place(customer);
    expect((await pay(customer, order.id)).body.error.code).toBe('ORDER_NOT_PAYABLE');
    const other = await loginAs('customer', 'other@example.com');
    expect((await pay(other, order.id)).status).toBe(404);
    expect((await pay(null, order.id)).status).toBe(401);
    expect((await pay(await loginAs('staff'), order.id)).status).toBe(403);
    expect((await request(app).post(`/api/v1/payments/orders/${order.id}/online`).set(customer.headers).send({ method: 'card' })).status).toBe(400);
  });

  it('tapping Pay twice gives the same link and one provider request', async () => {
    const { customer, order } = await confirmedOrder();
    const first = await pay(customer, order.id);
    const second = await pay(customer, order.id);
    expect(second.body.data.checkoutUrl).toBe(first.body.data.checkoutUrl);
    expect(fake.calls).toHaveLength(1);
    expect(await db('payments').where({ order_id: order.id })).toHaveLength(1);
  });

  it('makes a new link when the old one expired', async () => {
    const { customer, order } = await confirmedOrder();
    await pay(customer, order.id);
    await db('payments').update({ expires_at: new Date(Date.now() - 1000) });
    const again = await pay(customer, order.id);
    expect(again.body.data.checkoutUrl).toBe('https://pay.example/2');
    expect((await db('payments').orderBy('id')).map((p) => p.status)).toEqual(['expired', 'pending']);
  });

  it('marks the attempt failed when Xendit is down, and lets the customer retry', async () => {
    const { customer, order } = await confirmedOrder();
    fake.state.fail = true;
    expect((await pay(customer, order.id)).status).toBe(502);
    expect((await db('payments').first()).status).toBe('failed');
    fake.state.fail = false;
    expect((await pay(customer, order.id)).status).toBe(201);
  });

  it('is unavailable when not configured', async () => {
    const { customer, order } = await confirmedOrder();
    const bare = createApp({ db, mailer: { async send() {} }, xendit: { client: createXenditClient({}), webhookToken: undefined, successUrl: undefined, failureUrl: undefined } });
    const res = await request(bare).post(`/api/v1/payments/orders/${order.id}/online`).set(customer.headers).send({ method: 'gcash' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('PAYMENTS_NOT_CONFIGURED');
  });

  it('refuses an order that is already paid (cash)', async () => {
    const { staff, customer, order } = await confirmedOrder();
    await request(app).post(`/api/v1/payments/orders/${order.id}/cash`).set(staff.headers);
    expect((await pay(customer, order.id)).body.error.code).toBe('ALREADY_PAID');
  });
});

describe('Xendit webhook', () => {
  it('rejects a missing or wrong token', async () => {
    expect((await webhook(hook(1), 'wrong')).status).toBe(401);
    expect((await webhook(hook(1), null)).status).toBe(401);
  });

  it('marks the payment and the order paid after Xendit confirms the status', async () => {
    const { customer, order } = await confirmedOrder();
    const started = await pay(customer, order.id);
    fake.state.status = 'SUCCEEDED';
    expect((await webhook(hook(started.body.data.paymentId))).status).toBe(200);
    const row = await db('payments').where({ id: started.body.data.paymentId }).first();
    expect(row).toMatchObject({ status: 'paid', provider_payment_id: 'py-test-1' });
    expect(row.paid_at).not.toBeNull();
    expect((await db('orders').where({ id: order.id }).first()).payment_status).toBe('paid');
    expect(await db('audit_logs').where({ action: 'payment.online_paid' })).toHaveLength(1);
    expect((await db('notifications').where({ category: 'payments' })).map((n) => n.title)).toEqual(['Payment received']);
  });

  it('does not trust the webhook body: if Xendit says it is not paid, nothing changes', async () => {
    const { customer, order } = await confirmedOrder();
    const started = await pay(customer, order.id);
    fake.state.status = 'REQUIRES_ACTION';
    expect((await webhook(hook(started.body.data.paymentId))).status).toBe(200);
    expect((await db('orders').where({ id: order.id }).first()).payment_status).toBe('unpaid');
    expect((await db('payments').first()).status).toBe('pending');
  });

  it('handles the same webhook twice, even at the same moment, as one payment', async () => {
    const { customer, order } = await confirmedOrder();
    const started = await pay(customer, order.id);
    fake.state.status = 'SUCCEEDED';
    const results = await Promise.all([1, 2, 3].map(() => webhook(hook(started.body.data.paymentId))));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await db('audit_logs').where({ action: 'payment.online_paid' })).toHaveLength(1);
    expect(await db('payments').where({ status: 'paid' })).toHaveLength(1);
    expect(await db('notifications').where({ category: 'payments' })).toHaveLength(1);
  });

  it('records a failed or expired payment and leaves the order unpaid so the customer can retry', async () => {
    const { customer, order } = await confirmedOrder();
    const started = await pay(customer, order.id);
    fake.state.status = 'FAILED';
    await webhook({ event: 'payment.failure', data: { reference_id: `pay-${started.body.data.paymentId}`, failure_code: 'INSUFFICIENT_BALANCE' } });
    expect(await db('payments').first()).toMatchObject({ status: 'failed', failure_code: 'INSUFFICIENT_BALANCE' });
    expect((await db('orders').where({ id: order.id }).first()).payment_status).toBe('unpaid');
    expect((await db('notifications').where({ category: 'payments' })).map((n) => n.title)).toEqual(['Payment not completed']);
    expect((await pay(customer, order.id)).status).toBe(201);

    fake.state.status = 'EXPIRED';
    await webhook({ event: 'payment_request.expiry', data: { payment_request_id: 'pr-test-2' } });
    expect((await db('payments').orderBy('id')).map((p) => p.status)).toEqual(['failed', 'expired']);
  });

  it('ignores a webhook for a payment we do not know, without error', async () => {
    expect((await webhook(hook(999999))).status).toBe(200);
  });

  it('flags a payment that arrives after cash was already taken', async () => {
    const { staff, customer, order } = await confirmedOrder();
    const started = await pay(customer, order.id);
    await request(app).post(`/api/v1/payments/orders/${order.id}/cash`).set(staff.headers);
    fake.state.status = 'SUCCEEDED';
    await webhook(hook(started.body.data.paymentId));
    expect(await db('audit_logs').where({ action: 'payment.paid_twice' })).toHaveLength(1);
    expect(await db('payments').where({ method: 'gcash', status: 'paid' })).toHaveLength(1);
  });
});

describe('the Xendit client', () => {
  it('sends the documented request and never puts the key in errors', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push({ url, init });
      return { ok: true, text: async () => JSON.stringify({ payment_request_id: 'pr-1', status: 'REQUIRES_ACTION', actions: [{ type: 'REDIRECT_CUSTOMER', value: 'https://x/pay' }] }) };
    };
    const client = createXenditClient({ secretKey: 'xnd_development_secret', baseUrl: 'https://api.example', fetchImpl });
    const result = await client.createPaymentRequest({ referenceId: 'pay-1', amountCentavos: 12050, channelCode: 'GCASH', successUrl: 'a', failureUrl: 'b', description: 'd' });
    expect(result).toEqual({ paymentRequestId: 'pr-1', status: 'REQUIRES_ACTION', checkoutUrl: 'https://x/pay' });
    expect(seen[0].url).toBe('https://api.example/v3/payment_requests');
    expect(seen[0].init.headers['api-version']).toBe('2024-11-11');
    const body = JSON.parse(seen[0].init.body);
    expect(body).toMatchObject({ type: 'PAY', country: 'PH', currency: 'PHP', request_amount: 120.5, channel_code: 'GCASH', capture_method: 'AUTOMATIC' });
    expect(body.channel_properties).toEqual({ success_return_url: 'a', failure_return_url: 'b' });

    const failing = createXenditClient({ secretKey: 'xnd_development_secret', baseUrl: 'https://api.example', fetchImpl: async () => ({ ok: false, status: 400, text: async () => '{"error_code":"API_VALIDATION_ERROR"}' }) });
    const error = await failing.getPaymentRequest('pr-1').catch((e) => e);
    expect(error.code).toBe('PAYMENT_PROVIDER_ERROR');
    expect(JSON.stringify(error)).not.toContain('xnd_development_secret');
  });
});

describe('checking a payment without the webhook', () => {
  const check = (headers, id) => request(app).post(`/api/v1/payments/orders/${id}/online/check`).set(headers).send({});

  it('asks Xendit for the real status and marks the order paid once the customer has paid', async () => {
    const { customer, order } = await confirmedOrder();
    const started = await pay(customer, order.id);
    fake.state.status = 'SUCCEEDED';
    const res = await check(customer.headers, order.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ paymentId: started.body.data.paymentId, status: 'paid', providerStatus: 'SUCCEEDED' });
    expect((await db('orders').where({ id: order.id }).first('payment_status')).payment_status).toBe('paid');
    const again = await check(customer.headers, order.id);
    expect(again.status).toBe(404);
    expect(again.body.error.code).toBe('NO_OPEN_PAYMENT');
  });

  it('keeps the payment pending while Xendit still waits, and refuses someone else', async () => {
    const { customer, order } = await confirmedOrder();
    await pay(customer, order.id);
    const other = await loginAs('customer', 'other-checker@example.com');
    expect((await check(other.headers, order.id)).status).toBe(404);
    const res = await check(customer.headers, order.id);
    expect(res.body.data).toMatchObject({ status: 'pending', providerStatus: 'REQUIRES_ACTION' });
    expect((await db('orders').where({ id: order.id }).first('payment_status')).payment_status).toBe('unpaid');
  });
});
