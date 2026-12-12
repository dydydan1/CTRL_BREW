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
  const [id] = await db('users').insert({
    role_id: roleRow.id,
    full_name: `Test ${role}`,
    email: `${role}@example.com`,
    password_hash: passwordHash,
    email_verified_at: new Date(),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}

const addCategory = async (name) => (await db('categories').insert({ name }))[0];
const addProduct = async (categoryId, name, extra = {}) => (
  await db('products').insert({ category_id: categoryId, name, base_price_centavos: 10000, ...extra })
)[0];
const addGroup = async (name) => (await db('option_groups').insert({ name, selection_type: 'single', max_select: 1 }))[0];
const addChoice = async (groupId, name, extra = {}) => (await db('option_choices').insert({ option_group_id: groupId, name, ...extra }))[0];

async function clean() {
  await db('audit_logs').del();
  await db('product_option_groups').del();
  await db('option_choices').del();
  await db('option_groups').del();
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

describe('who may use the availability switch', () => {
  it('needs a login; customers are refused; owner and staff are allowed', async () => {
    const category = await addCategory('Coffee');
    const product = await addProduct(category, 'Latte');
    const group = await addGroup('Milk');
    const choice = await addChoice(group, 'Oat');
    const calls = (headers = {}) => [
      request(app).get('/api/v1/catalog/availability').set(headers),
      request(app).put(`/api/v1/catalog/products/${product}/availability`).set(headers).send({ isAvailable: false }),
      request(app).put(`/api/v1/catalog/option-choices/${choice}/availability`).set(headers).send({ isAvailable: false }),
    ];

    for (const res of await Promise.all(calls())) expect(res.status).toBe(401);

    const customer = await loginAs('customer');
    for (const res of await Promise.all(calls(customer.headers))) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
    expect((await db('products').where({ id: product }).first()).is_available).toBe(1);

    for (const role of ['staff', 'owner']) {
      const { headers } = await loginAs(role);
      for (const res of await Promise.all(calls(headers))) expect(res.status, role).toBe(200);
    }
  });

  it('gives staff the switch only, not the rest of the catalog', async () => {
    const { headers } = await loginAs('staff');
    const category = await addCategory('Coffee');
    const product = await addProduct(category, 'Latte');

    const attempts = [
      request(app).post('/api/v1/catalog/categories').set(headers).send({ name: 'Tea' }),
      request(app).get('/api/v1/catalog/products').set(headers),
      request(app).patch(`/api/v1/catalog/products/${product}`).set(headers).send({ basePriceCentavos: 1 }),
      request(app).post('/api/v1/catalog/option-groups').set(headers).send({ name: 'Size', selectionType: 'single' }),
    ];
    for (const res of await Promise.all(attempts)) expect(res.status).toBe(403);
    expect((await db('products').where({ id: product }).first()).base_price_centavos).toBe(10000);
  });

  it('gives the permission to owner and staff only', async () => {
    const holders = await db('role_permissions as rp')
      .join('roles as r', 'r.id', 'rp.role_id')
      .join('permissions as p', 'p.id', 'rp.permission_id')
      .where('p.code', 'catalog.availability')
      .pluck('r.code');
    expect(holders.sort()).toEqual(['owner', 'staff']);
  });
});

describe('GET /api/v1/catalog/availability', () => {
  it('lists active products and every choice with their switch', async () => {
    const { headers } = await loginAs('staff');
    const coffee = await addCategory('Coffee');
    const tea = await addCategory('Tea');
    await addProduct(tea, 'Milk Tea');
    await addProduct(coffee, 'Latte');
    await addProduct(coffee, 'Americano', { is_available: false });
    await addProduct(coffee, 'Old Blend', { archived_at: new Date() });
    const size = await addGroup('Size');
    const milk = await addGroup('Milk');
    await addChoice(size, 'Regular');
    await addChoice(milk, 'Oat', { is_available: false });

    const res = await request(app).get('/api/v1/catalog/availability').set(headers);
    expect(res.status).toBe(200);
    expect(res.body.data.products.map((p) => [p.name, p.isAvailable])).toEqual([
      ['Americano', false], ['Latte', true], ['Milk Tea', true],
    ]);
    expect(res.body.data.products[0]).toEqual({
      id: expect.any(Number), name: 'Americano', categoryId: coffee, categoryName: 'Coffee', isAvailable: false,
    });
    expect(res.body.data.optionChoices).toEqual([
      { id: expect.any(Number), name: 'Oat', optionGroupId: milk, optionGroupName: 'Milk', isAvailable: false },
      { id: expect.any(Number), name: 'Regular', optionGroupId: size, optionGroupName: 'Size', isAvailable: true },
    ]);
  });
});

describe('PUT /api/v1/catalog/products/:id/availability', () => {
  it('marks a product sold out and back, visible on the public menu, with an audit entry', async () => {
    const { id: staffId, headers } = await loginAs('staff');
    const category = await addCategory('Coffee');
    const product = await addProduct(category, 'Latte');
    const set = (isAvailable) => request(app).put(`/api/v1/catalog/products/${product}/availability`).set(headers).send({ isAvailable });
    const menu = async () => (await request(app).get(`/api/v1/menu/products/${product}`)).body.data.product.isAvailable;

    const off = await set(false);
    expect(off.body.data.product).toEqual({ id: product, name: 'Latte', isAvailable: false });
    expect(await menu()).toBe(false);

    expect((await set(true)).body.data.product.isAvailable).toBe(true);
    expect(await menu()).toBe(true);

    const audits = await db('audit_logs').where({ action: 'product.availability_set' }).orderBy('id');
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({ actor_user_id: staffId, actor_role: 'staff', entity_id: String(product) });
    expect(audits.map((a) => a.metadata)).toEqual([{ isAvailable: false }, { isAvailable: true }]);
  });

  it('does nothing and logs nothing when the value is already set', async () => {
    const { headers } = await loginAs('staff');
    const product = await addProduct(await addCategory('Coffee'), 'Latte');
    const res = await request(app).put(`/api/v1/catalog/products/${product}/availability`).set(headers).send({ isAvailable: true });
    expect(res.status).toBe(200);
    expect(await db('audit_logs').where({ action: 'product.availability_set' })).toHaveLength(0);
  });

  it('rejects other fields, bad values, unknown and archived products', async () => {
    const { headers } = await loginAs('staff');
    const category = await addCategory('Coffee');
    const product = await addProduct(category, 'Latte');
    const archived = await addProduct(category, 'Old', { archived_at: new Date() });
    const put = (id, body) => request(app).put(`/api/v1/catalog/products/${id}/availability`).set(headers).send(body);

    for (const body of [{}, { isAvailable: 'no' }, { isAvailable: 0 }, { isAvailable: false, basePriceCentavos: 1 }]) {
      expect((await put(product, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await put('abc', { isAvailable: false })).status).toBe(400);
    expect((await put(99999, { isAvailable: false })).body.error.code).toBe('PRODUCT_NOT_FOUND');
    expect((await put(archived, { isAvailable: false })).body.error.code).toBe('PRODUCT_ARCHIVED');
    expect((await db('products').where({ id: product }).first()).is_available).toBe(1);
  });
});

describe('PUT /api/v1/catalog/option-choices/:id/availability', () => {
  it('marks a choice sold out and back, visible on the public product, with an audit entry', async () => {
    const { id: staffId, headers } = await loginAs('staff');
    const product = await addProduct(await addCategory('Coffee'), 'Latte');
    const group = await addGroup('Milk');
    const choice = await addChoice(group, 'Oat', { price_delta_centavos: 2500 });
    await db('product_option_groups').insert({ product_id: product, option_group_id: group });
    const set = (isAvailable) => request(app).put(`/api/v1/catalog/option-choices/${choice}/availability`).set(headers).send({ isAvailable });
    const onMenu = async () => (await request(app).get(`/api/v1/menu/products/${product}`))
      .body.data.product.optionGroups[0].choices[0].isAvailable;

    const off = await set(false);
    expect(off.body.data.choice).toEqual({ id: choice, name: 'Oat', isAvailable: false });
    expect(await onMenu()).toBe(false);
    await set(true);
    expect(await onMenu()).toBe(true);
    expect((await set(true)).status).toBe(200);

    const audits = await db('audit_logs').where({ action: 'option_choice.availability_set' }).orderBy('id');
    expect(audits.map((a) => a.metadata)).toEqual([{ isAvailable: false }, { isAvailable: true }]);
    expect(audits[0]).toMatchObject({ actor_user_id: staffId, actor_role: 'staff', entity_type: 'option_choice' });
    expect((await db('option_choices').where({ id: choice }).first()).price_delta_centavos).toBe(2500);
  });

  it('rejects bad input and unknown choices', async () => {
    const { headers } = await loginAs('staff');
    const choice = await addChoice(await addGroup('Milk'), 'Oat');
    const put = (id, body) => request(app).put(`/api/v1/catalog/option-choices/${id}/availability`).set(headers).send(body);

    expect((await put(choice, {})).status).toBe(400);
    expect((await put(choice, { isAvailable: false, priceDeltaCentavos: 0 })).status).toBe(400);
    expect((await put('abc', { isAvailable: false })).status).toBe(400);
    expect((await put(99999, { isAvailable: false })).body.error.code).toBe('CHOICE_NOT_FOUND');
  });
});
