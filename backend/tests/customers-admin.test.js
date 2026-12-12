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

async function addUser(role, email, fullName = `Test ${role}`) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id, full_name: fullName, email, password_hash: passwordHash, email_verified_at: new Date(),
  });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  return id;
}
async function loginAs(role, email = `${role}@example.com`, fullName) {
  const id = await addUser(role, email, fullName);
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}

async function clean() {
  await db('audit_logs').del();
  await db('notifications').del();
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('order_status_history').del();
  await db('order_item_options').del();
  await db('order_items').del();
  await db('orders').del();
  await db('rewards').del();
  await db('account_deletion_requests').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.destroy();
});

const get = (owner, path) => request(app).get(`/api/v1/owner/customers${path}`).set(owner.headers);
const post = (owner, path, body = {}) => request(app).post(`/api/v1/owner/customers${path}`).set(owner.headers).send(body);
const addOrder = (userId, status = 'completed', total = 10000) => db('orders').insert({
  order_number: `T-${Math.random().toString(36).slice(2, 8)}`, user_id: userId, customer_name: 'x', order_type: 'takeout', status,
  subtotal_centavos: total, total_centavos: total, client_request_id: randomUUID(),
}).then(([id]) => id);

describe('who may manage customers', () => {
  it('is the owner only', async () => {
    expect((await request(app).get('/api/v1/owner/customers')).status).toBe(401);
    const customer = await loginAs('customer');
    const staff = await loginAs('staff');
    expect((await get(customer, '')).status).toBe(403);
    expect((await get(staff, '')).status).toBe(403);
    expect((await get(await loginAs('owner'), '')).status).toBe(200);
  });
});

describe('viewing customers', () => {
  it('lists only customers, with search, status filter and paging', async () => {
    const owner = await loginAs('owner');
    await addUser('staff', 'staff@example.com');
    await addUser('customer', 'ana@example.com', 'Ana Reyes');
    await addUser('customer', 'ben@example.com', 'Ben Cruz');
    const blocked = await addUser('customer', 'cara@example.com', 'Cara 100%');
    await db('users').where({ id: blocked }).update({ status: 'restricted' });

    const all = (await get(owner, '')).body.data;
    expect(all.total).toBe(3);
    expect(all.items.map((c) => c.fullName)).toEqual(['Cara 100%', 'Ben Cruz', 'Ana Reyes']);
    expect((await get(owner, '?search=reyes')).body.data.items.map((c) => c.email)).toEqual(['ana@example.com']);
    expect((await get(owner, '?search=100%25')).body.data.items.map((c) => c.fullName)).toEqual(['Cara 100%']);
    expect((await get(owner, '?status=restricted')).body.data.total).toBe(1);
    expect((await get(owner, '?limit=1&offset=1')).body.data).toMatchObject({ total: 3, items: [{ fullName: 'Ben Cruz' }] });
    expect((await get(owner, '?status=bogus')).status).toBe(400);
    expect(JSON.stringify(all)).not.toContain('password');
  });

  it('shows one customer with order and points totals, and never a staff account', async () => {
    const owner = await loginAs('owner');
    const staffId = await addUser('staff', 'staff@example.com');
    const id = await addUser('customer', 'ana@example.com', 'Ana Reyes');
    await addOrder(id, 'completed', 12000);
    await addOrder(id, 'completed', 8000);
    await addOrder(id, 'cancelled', 5000);
    await db('points_transactions').insert([{ user_id: id, type: 'earn', points: 5, note: 'a' }, { user_id: id, type: 'earn', points: 5, note: 'b' }]);
    const res = await get(owner, `/${id}`);
    expect(res.body.data).toMatchObject({
      fullName: 'Ana Reyes', status: 'active', emailVerified: true, nearbyPromotionsOptIn: false, locationPermissionState: 'unknown',
      stats: { ordersCount: 3, completedOrdersCount: 2, completedSalesCentavos: 20000, pointsEarned: 10 }, deletionRequest: null,
    });
    expect((await get(owner, `/${staffId}`)).status).toBe(404);
    expect((await get(owner, '/999999')).status).toBe(404);
  });

  it('shows order history, loyalty history and reward redemptions', async () => {
    const owner = await loginAs('owner');
    const id = await addUser('customer', 'ana@example.com');
    const other = await addUser('customer', 'ben@example.com');
    await addOrder(id); await addOrder(id, 'pending'); await addOrder(other);
    await db('points_transactions').insert({ user_id: id, type: 'adjust', points: 60, note: 'gift' });
    const [rewardId] = await db('rewards').insert({ name: 'Free latte', required_points: 50 });
    await db('reward_redemptions').insert({
      user_id: id, reward_id: rewardId, points: 50, status: 'active', expires_at: new Date(Date.now() - 1000),
    });

    const orders = (await get(owner, `/${id}/orders`)).body.data;
    expect(orders).toHaveLength(2);
    expect(orders.map((o) => o.status)).toEqual(['pending', 'completed']);
    const loyalty = (await get(owner, `/${id}/loyalty`)).body.data;
    expect(loyalty.items).toMatchObject([{ type: 'adjust', points: 60, note: 'gift' }]);
    const redemptions = (await get(owner, `/${id}/redemptions`)).body.data;
    expect(redemptions).toMatchObject([{ rewardName: 'Free latte', points: 50, status: 'expired' }]);
    expect(JSON.stringify(redemptions)).not.toContain('qrToken');
    expect((await get(owner, `/${id}/orders?limit=1`)).body.data).toHaveLength(1);
  });
});

describe('changing an account', () => {
  const login = (email) => request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });

  it('deactivates, blocks login and sessions at once, and reactivates', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer', 'ana@example.com');
    const res = await post(owner, `/${customer.id}/deactivate`, { reason: 'Asked by phone' });
    expect(res.body.data).toMatchObject({ status: 'deactivated', deactivatedBy: 'owner' });
    expect((await request(app).get('/api/v1/users/me').set(customer.headers)).status).toBe(401);
    expect((await login('ana@example.com')).body.error.code).toBe('ACCOUNT_DEACTIVATED');
    expect(await db('refresh_tokens').where({ user_id: customer.id }).whereNull('revoked_at')).toHaveLength(0);

    const back = await post(owner, `/${customer.id}/reactivate`);
    expect(back.body.data).toMatchObject({ status: 'active', deactivatedBy: null });
    expect((await login('ana@example.com')).status).toBe(200);
    const actions = (await db('audit_logs').orderBy('id')).map((a) => a.action).filter((a) => a.startsWith('customer.'));
    expect(actions).toEqual(['customer.deactivate', 'customer.reactivate']);
  });

  it('restricts an account, and the customer cannot undo it by logging in', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer', 'ana@example.com');
    expect((await post(owner, `/${customer.id}/restrict`, { reason: 'Prank orders' })).body.data.status).toBe('restricted');
    expect((await login('ana@example.com')).body.error.code).toBe('ACCOUNT_RESTRICTED');
    expect((await post(owner, `/${customer.id}/reactivate`, { reason: 'Talked it over' })).body.data.status).toBe('active');
    const log = await db('audit_logs').where({ action: 'customer.reactivate' }).first();
    expect(log.metadata).toMatchObject({ from: 'restricted', to: 'active', reason: 'Talked it over' });
  });

  it('lets the owner reactivate an account the customer deactivated themselves', async () => {
    const owner = await loginAs('owner');
    const id = await addUser('customer', 'ana@example.com');
    await db('users').where({ id }).update({ status: 'deactivated', deactivated_by: 'customer' });
    expect((await post(owner, `/${id}/reactivate`)).body.data.status).toBe('active');
  });

  it('refuses impossible moves, needs a reason, and only touches customers', async () => {
    const owner = await loginAs('owner');
    const staffId = await addUser('staff', 'staff@example.com');
    const id = await addUser('customer', 'ana@example.com');
    expect((await post(owner, `/${id}/deactivate`, {})).status).toBe(400);
    expect((await post(owner, `/${id}/deactivate`, { reason: '  ' })).status).toBe(400);
    expect((await post(owner, `/${id}/reactivate`)).body.error.code).toBe('INVALID_ACCOUNT_STATE'); // already active
    await post(owner, `/${id}/deactivate`, { reason: 'x' });
    expect((await post(owner, `/${id}/deactivate`, { reason: 'x' })).body.error.code).toBe('INVALID_ACCOUNT_STATE');
    await db('users').where({ id }).update({ status: 'deletion_requested' });
    expect((await post(owner, `/${id}/restrict`, { reason: 'x' })).body.error.code).toBe('INVALID_ACCOUNT_STATE');
    expect((await post(owner, `/${id}/reactivate`)).body.error.code).toBe('INVALID_ACCOUNT_STATE');
    expect((await post(owner, `/${staffId}/deactivate`, { reason: 'x' })).status).toBe(404);
    expect((await db('users').where({ id: staffId }).first()).status).toBe('active');
  });
});
