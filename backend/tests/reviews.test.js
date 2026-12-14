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
let latte; let mocha;

async function loginAs(role, email = `${role}@example.com`, fullName = `Juan ${role}`) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id, full_name: fullName, email, password_hash: passwordHash, email_verified_at: new Date(),
  });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}
async function clean() {
  await db('reviews').del();
  await db('audit_logs').del();
  await db('order_items').del();
  await db('orders').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(async () => {
  await clean();
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  [mocha] = await db('products').insert({ category_id: category, name: 'Mocha', base_price_centavos: 13000 });
});
afterAll(async () => { await clean(); await db.destroy(); });

async function addOrder(userId, status = 'completed') {
  const [id] = await db('orders').insert({
    order_number: `T-${Math.random().toString(36).slice(2, 8)}`, user_id: userId, customer_name: 'x', order_type: 'takeout', status,
    subtotal_centavos: 12000, total_centavos: 12000, client_request_id: randomUUID(),
  });
  await db('order_items').insert({ order_id: id, product_id: latte, product_name: 'Latte', quantity: 1, unit_price_centavos: 12000, line_total_centavos: 12000 });
  return id;
}
const submit = (c, body) => request(app).post('/api/v1/reviews').set(c.headers).send(body);
const moderate = (owner, id, action, body = {}) => request(app).post(`/api/v1/owner/reviews/${id}/${action}`).set(owner.headers).send(body);

describe('submitting reviews', () => {
  it('needs a customer', async () => {
    expect((await request(app).post('/api/v1/reviews').send({})).status).toBe(401);
    const staff = await loginAs('staff');
    expect((await submit(staff, { orderId: 1, rating: 5 })).status).toBe(403);
  });

  it('requires a completed order of the customer', async () => {
    const customer = await loginAs('customer');
    const other = await loginAs('customer', 'other@example.com');
    const pending = await addOrder(customer.id, 'preparing');
    expect((await submit(customer, { orderId: pending, rating: 5 })).body.error.code).toBe('ORDER_NOT_COMPLETED');
    const done = await addOrder(customer.id);
    expect((await submit(other, { orderId: done, rating: 5 })).status).toBe(404);
  });

  it('accepts a product review once, only for a product in the order', async () => {
    const customer = await loginAs('customer');
    const order = await addOrder(customer.id);
    const res = await submit(customer, { orderId: order, productId: latte, rating: 4, comment: 'Smooth' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ productId: latte, productName: 'Latte', rating: 4, status: 'pending' });
    expect((await submit(customer, { orderId: order, productId: latte, rating: 5 })).body.error.code).toBe('ALREADY_REVIEWED');
    expect((await submit(customer, { orderId: order, productId: mocha, rating: 5 })).body.error.code).toBe('PRODUCT_NOT_IN_ORDER');
  });

  it('accepts one experience rating per order and validates the rating', async () => {
    const customer = await loginAs('customer');
    const order = await addOrder(customer.id);
    expect((await submit(customer, { orderId: order, rating: 6 })).status).toBe(400);
    expect((await submit(customer, { orderId: order, rating: 5 })).status).toBe(201);
    expect((await submit(customer, { orderId: order, rating: 3 })).body.error.code).toBe('ALREADY_REVIEWED');
    const mine = await request(app).get('/api/v1/reviews/mine').set(customer.headers);
    expect(mine.body.data.total).toBe(1);
  });
});

describe('moderation and public lists', () => {
  it('shows only approved reviews, with first name and an average', async () => {
    const owner = await loginAs('owner');
    const customer = await loginAs('customer', 'c@example.com', 'Maria Santos');
    const o1 = await addOrder(customer.id);
    const o2 = await addOrder(customer.id);
    const a = (await submit(customer, { orderId: o1, productId: latte, rating: 5, comment: 'Great' })).body.data.id;
    const b = (await submit(customer, { orderId: o2, productId: latte, rating: 2, comment: 'Meh' })).body.data.id;
    await submit(customer, { orderId: o1, rating: 4 });

    const empty = await request(app).get(`/api/v1/reviews/products/${latte}`);
    expect(empty.body.data).toMatchObject({ total: 0, summary: { count: 0, average: null } });

    expect((await moderate(owner, a, 'approve')).body.data.status).toBe('approved');
    expect((await moderate(owner, b, 'reject')).body.error.code).toBe('NOTE_REQUIRED');
    expect((await moderate(owner, b, 'reject', { note: 'Rude' })).body.data.status).toBe('rejected');

    const list = await request(app).get(`/api/v1/reviews/products/${latte}`);
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0]).toMatchObject({ rating: 5, reviewer: 'Maria' });
    expect(list.body.data.summary).toEqual({ count: 1, average: 5 });
    expect((await request(app).get('/api/v1/reviews')).body.data.total).toBe(0);

    const mine = await request(app).get('/api/v1/reviews/mine').set(customer.headers);
    expect(mine.body.data.items.find((r) => r.id === b)).toMatchObject({ status: 'rejected', moderationNote: 'Rude' });
  });

  it('is decided once, by the owner only', async () => {
    const owner = await loginAs('owner');
    const staff = await loginAs('staff');
    const customer = await loginAs('customer');
    const order = await addOrder(customer.id);
    const id = (await submit(customer, { orderId: order, rating: 5 })).body.data.id;
    expect((await moderate(staff, id, 'approve')).status).toBe(403);
    expect((await moderate(customer, id, 'approve')).status).toBe(403);
    expect((await moderate(owner, 999999, 'approve')).status).toBe(404);
    expect((await moderate(owner, id, 'approve')).status).toBe(200);
    expect((await moderate(owner, id, 'reject', { note: 'x' })).body.error.code).toBe('REVIEW_ALREADY_DECIDED');
    expect(await db('audit_logs').where({ action: 'review.approve' })).toHaveLength(1);
    const pending = await request(app).get('/api/v1/owner/reviews?status=pending').set(owner.headers);
    expect(pending.body.data.total).toBe(0);
    expect((await request(app).get('/api/v1/reviews')).body.data.summary).toEqual({ count: 1, average: 5 });
  });
});
