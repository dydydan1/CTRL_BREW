import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

// One whole shop day through the public API only, the way the apps will use it, then consistency checks
// that every number agrees with every other number.
const db = createDatabase();
const sent = [];
const app = createApp({ db, mailer: { async send(message) { sent.push(message); } } });
const PASSWORD = 'kape-at-tinapay';
const api = (method, path, token, body) => {
  const call = request(app)[method](`/api/v1${path}`);
  if (token) call.set('Authorization', `Bearer ${token}`);
  return body === undefined ? call : call.send(body);
};
const ok = (res, status = 200) => { expect(res.status, JSON.stringify(res.body)).toBe(status); return res.body.data; };

async function clean() {
  for (const table of ['reviews', 'reward_redemptions', 'points_transactions', 'refunds', 'payments', 'promotion_usages', 'notifications', 'notification_preferences',
    'order_time_proposals', 'order_status_history', 'order_item_options', 'order_items', 'orders', 'order_counters', 'promotions', 'rewards', 'product_option_groups',
    'option_choices', 'option_groups', 'products', 'categories', 'audit_logs', 'verification_codes', 'refresh_tokens', 'customer_profiles', 'users']) {
    await db(table).del();
  }
}
let owner; let staff; let customer;
const ids = {};

beforeAll(async () => {
  await clean();
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
  const hash = await hashPassword(PASSWORD);
  const tokens = {};
  for (const role of ['owner', 'staff']) {
    const roleRow = await db('roles').where({ code: role }).first('id');
    await db('users').insert({ role_id: roleRow.id, full_name: role, email: `${role}@example.com`, password_hash: hash, email_verified_at: new Date() });
    tokens[role] = ok(await api('post', '/auth/login', null, { email: `${role}@example.com`, password: PASSWORD })).accessToken;
  }
  owner = tokens.owner; staff = tokens.staff;
});
afterAll(async () => { await clean(); await db.destroy(); });

describe('a day at the shop', () => {
  it('owner sets up the menu, a promotion and a reward', async () => {
    const category = ok(await api('post', '/catalog/categories', owner, { name: 'Coffee' }), 201).category;
    const product = ok(await api('post', '/catalog/products', owner, { categoryId: category.id, name: 'Latte', basePriceCentavos: 12000 }), 201).product;
    ids.latte = product.id;
    const group = ok(await api('post', '/catalog/option-groups', owner, { name: 'Milk', selectionType: 'single', isRequired: true }), 201).optionGroup;
    ids.milk = group.id;
    ids.oat = ok(await api('post', `/catalog/option-groups/${ids.milk}/choices`, owner, { name: 'Oat', priceDeltaCentavos: 2000 }), 201).choice.id;
    ok(await api('put', `/catalog/products/${ids.latte}/option-groups`, owner, { optionGroupIds: [ids.milk] }));
    const now = Date.now();
    ids.promo = ok(await api('post', '/owner/promotions', owner, {
      title: '10% off', offerType: 'percentage', percentOff: 10, redemptionMethod: 'automatic', audience: 'all', visibility: 'general', minPurchaseCentavos: 0,
      startsAt: new Date(now - 3600_000).toISOString(), endsAt: new Date(now + 48 * 3600_000).toISOString(), isActive: true,
    }), 201).id;
    ids.reward = ok(await api('post', '/owner/rewards', owner, { name: 'Free pastry', requiredPoints: 5 }), 201).id;

    const menu = ok(await api('get', `/menu/products/${ids.latte}`)).product;
    expect(menu.optionGroups[0].choices[0]).toMatchObject({ name: 'Oat', priceDeltaCentavos: 2000 });
  });

  it('a customer registers, verifies by email and logs in', async () => {
    ok(await api('post', '/auth/register', null, { fullName: 'Ana Reyes', email: 'ana@example.com', mobileNumber: '0917 123 4567', password: PASSWORD, confirmPassword: PASSWORD }), 201);
    const code = sent.at(-1).text.match(/code is (\d{6})/)[1];
    ok(await api('post', '/auth/verify-email', null, { email: 'ana@example.com', code }));
    const session = ok(await api('post', '/auth/login', null, { email: 'ana@example.com', password: PASSWORD }));
    customer = session.accessToken;
    expect(session.user.role).toBe('customer');
  });

  it('prices the cart, applies the promotion and places the order once', async () => {
    const cart = { orderType: 'takeout', items: [{ productId: ids.latte, quantity: 2, selections: [{ optionGroupId: ids.milk, choiceIds: [ids.oat] }] }] };
    const quote = ok(await api('post', '/orders/quote', customer, cart));
    expect(quote).toMatchObject({ subtotalCentavos: 28000, discountCentavos: 2800, totalCentavos: 25200 }); // (12000 + 2000) x 2, 10% off
    const clientRequestId = randomUUID();
    const order = ok(await api('post', '/orders', customer, { ...cart, clientRequestId }), 201);
    const again = await api('post', '/orders', customer, { ...cart, clientRequestId });
    expect(again.body.data.id).toBe(order.id);
    expect(await db('orders')).toHaveLength(1);
    ids.order = order.id;
    expect(order).toMatchObject({ status: 'pending', totalCentavos: 25200, discountCentavos: 2800 });
  });

  it('staff confirm, take cash, prepare and complete; the customer is told at each step', async () => {
    const move = async (from, to) => ok(await api('post', `/queue/orders/${ids.order}/status`, staff, { expectedStatus: from, status: to }));
    await move('pending', 'confirmed');
    ids.payment = ok(await api('post', `/payments/orders/${ids.order}/cash`, staff), 201).id;
    expect(await db('orders').where({ id: ids.order }).first('payment_status')).toMatchObject({ payment_status: 'paid' });
    await move('confirmed', 'preparing');
    await move('preparing', 'ready_for_pickup');
    await move('ready_for_pickup', 'completed');
    const inbox = ok(await api('get', '/notifications', customer)).items.map((n) => n.title);
    expect(inbox).toEqual(expect.arrayContaining(['Order confirmed', 'Your order is ready', 'Order completed']));
  });

  it('earns points once the order is complete and paid, and spends them on a reward by QR', async () => {
    expect(ok(await api('get', '/loyalty', customer)).balance).toBe(5);
    const redemption = ok(await api('post', '/loyalty/redemptions', customer, { rewardId: ids.reward }), 201);
    const scanned = ok(await api('post', '/redemptions/scan', staff, { token: redemption.qrToken }));
    expect(scanned.status ?? 'redeemed').toBe('redeemed');
    expect(ok(await api('get', '/loyalty', customer)).balance).toBe(0);
    expect((await api('post', '/redemptions/scan', staff, { token: redemption.qrToken })).status).toBeGreaterThanOrEqual(400); // a QR works once
  });

  it('the customer reviews, the owner approves, and the public sees it', async () => {
    const review = ok(await api('post', '/reviews', customer, { orderId: ids.order, productId: ids.latte, rating: 5, comment: 'Lovely' }), 201);
    expect(ok(await api('get', `/reviews/products/${ids.latte}`)).total).toBe(0);
    ok(await api('post', `/owner/reviews/${review.id}/approve`, owner, {}));
    const list = ok(await api('get', `/reviews/products/${ids.latte}`));
    expect(list).toMatchObject({ total: 1, summary: { count: 1, average: 5 } });
    expect(list.items[0].reviewer).toBe('Ana');
  });

  it('the owner refunds part of the cash, and the reports agree', async () => {
    const refund = ok(await api('post', '/payments/refunds', owner, { paymentId: ids.payment, reason: 'other', amountCentavos: 5000 }), 201);
    ok(await api('post', `/payments/refunds/${refund.id}/complete-cash`, owner, {}));
    const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    const revenue = ok(await api('get', `/owner/analytics/revenue?from=${today}&to=${today}`, owner));
    expect(revenue.totals).toEqual({
      completedOrders: 1, grossSalesCentavos: 28000, discountsCentavos: 2800, refundsCentavos: 5000, netRevenueCentavos: 20200,
    });
    const methods = ok(await api('get', `/owner/analytics/payments?from=${today}&to=${today}`, owner)).methods;
    expect(methods).toEqual([{ method: 'cash', paymentsCount: 1, paidCentavos: 25200, refundedCentavos: 5000, netCentavos: 20200 }]);
    const loyalty = ok(await api('get', `/owner/analytics/loyalty?from=${today}&to=${today}`, owner));
    expect(loyalty).toMatchObject({ pointsEarned: 5, pointsRedeemed: 5 });
    const promo = ok(await api('get', `/owner/analytics/promotions?from=${today}&to=${today}`, owner)).promotions[0];
    expect(promo).toMatchObject({ completedOrders: 1, discountCentavos: 2800, netRevenueCentavos: 25200 });
  });

  it('every action by staff and the owner left an audit entry', async () => {
    const actions = (await db('audit_logs').pluck('action'));
    for (const expected of ['category.create', 'product.create', 'promotion.create', 'reward.create', 'order.status_change', 'payment.cash_verified',
      'reward.redeemed', 'review.approve', 'refund.create', 'refund.refunded']) {
      expect(actions, expected).toContain(expected);
    }
  });
});

describe('numbers agree with each other', () => {
  it('orders, payments, refunds and points add up', async () => {
    for (const order of await db('orders')) {
      expect(order.total_centavos, 'total = subtotal - discount').toBe(order.subtotal_centavos - order.discount_centavos);
      const [{ paid }] = await db('payments').where({ order_id: order.id, status: 'paid' }).sum({ paid: 'amount_centavos' });
      const [{ back }] = await db('refunds').where({ order_id: order.id, status: 'refunded' }).sum({ back: 'amount_centavos' });
      expect(Number(paid ?? 0), 'paid never exceeds the total').toBeLessThanOrEqual(order.total_centavos);
      expect(Number(back ?? 0), 'refunds never exceed what was paid').toBeLessThanOrEqual(Number(paid ?? 0));
      const lines = await db('order_items').where({ order_id: order.id });
      expect(lines.reduce((sum, line) => sum + line.line_total_centavos, 0), 'lines add up to the subtotal').toBe(order.subtotal_centavos);
    }
    for (const profile of await db('customer_profiles')) {
      const [{ total }] = await db('points_transactions').where({ user_id: profile.user_id }).sum({ total: 'points' });
      expect(profile.points_balance, 'balance = ledger').toBe(Number(total ?? 0));
    }
  });
});
