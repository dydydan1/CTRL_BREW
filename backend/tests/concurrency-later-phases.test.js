import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

// Double taps and two owners acting at once must never double-apply a change.
const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role, email = `${role}@example.com`) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({ role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date() });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}
async function clean() {
  await db('reviews').del();
  await db('audit_logs').del();
  await db('notifications').del();
  await db('announcements').del();
  await db('account_deletion_requests').del();
  await db('order_status_history').del();
  await db('order_items').del();
  await db('orders').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => { await clean(); await db.destroy(); });

describe('simultaneous requests', () => {
  it('publishes an announcement and sends its push only once', async () => {
    const owner = await loginAs('owner');
    await loginAs('customer');
    const made = await request(app).post('/api/v1/owner/announcements').set(owner.headers).send({ title: 'Hi', body: 'There', kind: 'event', sendPush: true });
    const results = await Promise.all([1, 2, 3].map(() => request(app).post(`/api/v1/owner/announcements/${made.body.data.id}/publish`).set(owner.headers)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await db('notifications')).toHaveLength(1);
    expect(await db('audit_logs').where({ action: 'announcement.publish' })).toHaveLength(1);
  });

  it('stores one review when the same one is sent several times at once', async () => {
    const customer = await loginAs('customer');
    const [category] = await db('categories').insert({ name: 'Coffee' });
    const [product] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
    const [order] = await db('orders').insert({
      order_number: 'T-1', user_id: customer.id, customer_name: 'x', order_type: 'takeout', status: 'completed',
      subtotal_centavos: 12000, total_centavos: 12000, client_request_id: randomUUID(),
    });
    await db('order_items').insert({ order_id: order, product_id: product, product_name: 'Latte', quantity: 1, unit_price_centavos: 12000, line_total_centavos: 12000 });
    const send = () => request(app).post('/api/v1/reviews').set(customer.headers).send({ orderId: order, productId: product, rating: 5 });
    const results = await Promise.all([send(), send(), send()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await db('reviews')).toHaveLength(1);
  });

  it('anonymises an account once when two owners approve at the same time', async () => {
    const owner = await loginAs('owner');
    const second = await loginAs('owner', 'owner2@example.com');
    const customer = await loginAs('customer');
    await request(app).post('/api/v1/users/me/deletion-request').set(customer.headers).send({ password: PASSWORD });
    const { id } = await db('account_deletion_requests').first('id');
    const results = await Promise.all([owner, second].map((who) => request(app).post(`/api/v1/owner/deletion-requests/${id}/approve`).set(who.headers).send({})));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await db('audit_logs').where({ action: 'customer.anonymise' })).toHaveLength(1);
    expect((await db('users').where({ id: customer.id }).first()).status).toBe('anonymised');
  });
});
