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

const addCategory = async (name, extra = {}) => (await db('categories').insert({ name, ...extra }))[0];
const addProduct = async (categoryId, name, extra = {}) => (
  await db('products').insert({ category_id: categoryId, name, base_price_centavos: 10000, ...extra })
)[0];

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

describe('public menu: GET /api/v1/menu/products', () => {
  it('lists visible products in menu order, sold-out ones included, with no login', async () => {
    const tea = await addCategory('Tea', { sort_order: 1 });
    const coffee = await addCategory('Coffee', { sort_order: 0 });
    const hidden = await addCategory('Seasonal', { sort_order: 2, is_active: false });
    await addProduct(tea, 'Milk Tea', { base_price_centavos: 9500 });
    await addProduct(coffee, 'Latte', { description: 'Espresso and milk', base_price_centavos: 12050 });
    await addProduct(coffee, 'Americano', { is_available: false });
    await addProduct(coffee, 'Old Blend', { archived_at: new Date() });
    await addProduct(hidden, 'Pumpkin Spice');

    const res = await request(app).get('/api/v1/menu/products');
    expect(res.status).toBe(200);
    expect(res.body.data.products.map((p) => p.name)).toEqual(['Americano', 'Latte', 'Milk Tea']);
    expect(res.body.data.products[1]).toEqual({
      id: expect.any(Number),
      categoryId: coffee,
      categoryName: 'Coffee',
      name: 'Latte',
      description: 'Espresso and milk',
      imageUrl: null,
      basePriceCentavos: 12050,
      isAvailable: true,
    });
    expect(res.body.data.products[0].isAvailable).toBe(false);
  });

  it('filters by category and validates the filter', async () => {
    const tea = await addCategory('Tea');
    const coffee = await addCategory('Coffee');
    await addProduct(tea, 'Milk Tea');
    await addProduct(coffee, 'Latte');

    const res = await request(app).get(`/api/v1/menu/products?categoryId=${tea}`);
    expect(res.body.data.products.map((p) => p.name)).toEqual(['Milk Tea']);
    expect((await request(app).get('/api/v1/menu/products?categoryId=abc')).status).toBe(400);
  });
});

describe('public menu: GET /api/v1/menu/products/:id', () => {
  it('returns one visible product and hides archived, inactive-category and unknown ones', async () => {
    const coffee = await addCategory('Coffee');
    const seasonal = await addCategory('Seasonal', { is_active: false });
    const ok = await addProduct(coffee, 'Latte');
    const archived = await addProduct(coffee, 'Old Blend', { archived_at: new Date() });
    const inactive = await addProduct(seasonal, 'Pumpkin Spice');

    const res = await request(app).get(`/api/v1/menu/products/${ok}`);
    expect(res.status).toBe(200);
    expect(res.body.data.product).toMatchObject({ id: ok, name: 'Latte', basePriceCentavos: 10000 });
    expect(res.body.data.product.archivedAt).toBeUndefined();
    expect(res.body.data.product.createdAt).toBeUndefined();

    for (const id of [archived, inactive, 99999]) {
      const gone = await request(app).get(`/api/v1/menu/products/${id}`);
      expect(gone.status, String(id)).toBe(404);
      expect(gone.body.error.code).toBe('PRODUCT_NOT_FOUND');
    }
    expect((await request(app).get('/api/v1/menu/products/abc')).status).toBe(400);
  });
});

describe('access to /api/v1/catalog/products', () => {
  it('needs a login and the catalog.manage permission (owner only)', async () => {
    const category = await addCategory('Coffee');
    const id = await addProduct(category, 'Latte');
    const calls = (headers = {}) => [
      request(app).get('/api/v1/catalog/products').set(headers),
      request(app).post('/api/v1/catalog/products').set(headers).send({ categoryId: category, name: 'Mocha', basePriceCentavos: 1 }),
      request(app).patch(`/api/v1/catalog/products/${id}`).set(headers).send({ name: 'Mocha' }),
      request(app).post(`/api/v1/catalog/products/${id}/archive`).set(headers),
      request(app).post(`/api/v1/catalog/products/${id}/restore`).set(headers),
    ];

    for (const res of await Promise.all(calls())) expect(res.status).toBe(401);
    for (const role of ['customer', 'staff']) {
      const { headers } = await loginAs(role);
      for (const res of await Promise.all(calls(headers))) expect(res.status, role).toBe(403);
    }
    expect(await db('products')).toHaveLength(1);
    expect((await db('products').first()).archived_at).toBeNull();
  });
});

describe('owner product management', () => {
  const post = (headers, body) => request(app).post('/api/v1/catalog/products').set(headers).send(body);

  it('creates a product and writes an audit entry', async () => {
    const { id: ownerId, headers } = await loginAs('owner');
    const category = await addCategory('Coffee');

    const res = await post(headers, {
      categoryId: category, name: '  Latte ', description: ' Espresso and milk ', basePriceCentavos: 12050,
      imageUrl: 'https://cdn.example.com/latte.jpg',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.product).toMatchObject({
      categoryId: category, categoryName: 'Coffee', name: 'Latte', description: 'Espresso and milk',
      imageUrl: 'https://cdn.example.com/latte.jpg', basePriceCentavos: 12050, isAvailable: true, isArchived: false,
    });

    const audit = await db('audit_logs').where({ action: 'product.create' }).first();
    expect(audit).toMatchObject({ actor_user_id: ownerId, entity_type: 'product', entity_id: String(res.body.data.product.id) });
    expect(audit.metadata).toEqual({ name: 'Latte', basePriceCentavos: 12050 });
  });

  it('can create a product that starts sold out, with no description or image', async () => {
    const { headers } = await loginAs('owner');
    const category = await addCategory('Coffee');
    const res = await post(headers, { categoryId: category, name: 'Mocha', basePriceCentavos: 0, isAvailable: false });
    expect(res.body.data.product).toMatchObject({ description: null, imageUrl: null, basePriceCentavos: 0, isAvailable: false });
  });

  it('validates the body', async () => {
    const { headers } = await loginAs('owner');
    const category = await addCategory('Coffee');
    const good = { categoryId: category, name: 'Latte', basePriceCentavos: 12050 };
    const bad = [
      {}, { ...good, name: '  ' }, { ...good, name: 'x'.repeat(101) }, { ...good, basePriceCentavos: -1 },
      { ...good, basePriceCentavos: 120.5 }, { ...good, basePriceCentavos: '12050' }, { ...good, basePriceCentavos: 1_000_001 },
      { ...good, imageUrl: 'http://cdn.example.com/a.jpg' }, { ...good, imageUrl: 'javascript:alert(1)' },
      { ...good, description: 'x'.repeat(1001) }, { ...good, isAvailable: 'yes' }, { ...good, isArchived: true },
      { ...good, categoryId: 'one' },
    ];
    for (const body of bad) {
      const res = await post(headers, body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const noCategory = await post(headers, { ...good, categoryId: 99999 });
    expect(noCategory.status).toBe(400);
    expect(noCategory.body.error.details[0].path).toBe('categoryId');
    expect(await db('products')).toHaveLength(0);
  });

  it('refuses a second product with the same name in a category, but allows it in another', async () => {
    const { headers } = await loginAs('owner');
    const coffee = await addCategory('Coffee');
    const tea = await addCategory('Tea');
    await addProduct(coffee, 'Special');

    const dup = await post(headers, { categoryId: coffee, name: 'SPECIAL', basePriceCentavos: 100 });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('PRODUCT_NAME_TAKEN');
    expect((await post(headers, { categoryId: tea, name: 'Special', basePriceCentavos: 100 })).status).toBe(201);
  });

  it('updates fields, records the price change, and can clear the description and image', async () => {
    const { id: ownerId, headers } = await loginAs('owner');
    const coffee = await addCategory('Coffee');
    const tea = await addCategory('Tea');
    const id = await addProduct(coffee, 'Latte', { description: 'Old', image_url: 'https://cdn.example.com/a.jpg' });
    const patch = (body) => request(app).patch(`/api/v1/catalog/products/${id}`).set(headers).send(body);

    const res = await patch({ name: 'Iced Latte', basePriceCentavos: 13000, categoryId: tea, isAvailable: false, description: '', imageUrl: null });
    expect(res.status).toBe(200);
    expect(res.body.data.product).toMatchObject({
      name: 'Iced Latte', categoryId: tea, categoryName: 'Tea', basePriceCentavos: 13000, isAvailable: false, description: null, imageUrl: null,
    });

    const audit = await db('audit_logs').where({ action: 'product.update', actor_user_id: ownerId }).first();
    expect(audit.metadata).toEqual({
      fields: ['category_id', 'name', 'description', 'image_url', 'base_price_centavos', 'is_available'],
      basePriceCentavos: { from: 10000, to: 13000 },
      isAvailable: false,
    });
  });

  it('refuses a rename or move that clashes with another product, leaving the product unchanged', async () => {
    const { headers } = await loginAs('owner');
    const coffee = await addCategory('Coffee');
    const tea = await addCategory('Tea');
    await addProduct(coffee, 'Special');
    const id = await addProduct(tea, 'Special');
    const patch = (body) => request(app).patch(`/api/v1/catalog/products/${id}`).set(headers).send(body);

    expect((await patch({ categoryId: coffee })).body.error.code).toBe('PRODUCT_NAME_TAKEN');
    await addProduct(tea, 'Other');
    expect((await patch({ name: 'other' })).body.error.code).toBe('PRODUCT_NAME_TAKEN');
    expect(await db('products').where({ id }).first()).toMatchObject({ category_id: tea, name: 'Special' });
    expect((await patch({ name: 'Special', basePriceCentavos: 500 })).status).toBe(200);
  });

  it('answers 404, 400 and 409 for missing, malformed and archived products', async () => {
    const { headers } = await loginAs('owner');
    const coffee = await addCategory('Coffee');
    const live = await addProduct(coffee, 'Latte');
    const archived = await addProduct(coffee, 'Old', { archived_at: new Date() });
    const patch = (id, body) => request(app).patch(`/api/v1/catalog/products/${id}`).set(headers).send(body);

    expect((await patch(99999, { name: 'x' })).body.error.code).toBe('PRODUCT_NOT_FOUND');
    expect((await patch('abc', { name: 'x' })).status).toBe(400);
    expect((await patch(live, {})).status).toBe(400);
    expect((await patch(live, { categoryId: 99999 })).status).toBe(400);
    const edit = await patch(archived, { name: 'x' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('PRODUCT_ARCHIVED');
  });

  it('archives and restores, hiding the product from the menu and the default owner list', async () => {
    const { headers } = await loginAs('owner');
    const coffee = await addCategory('Coffee');
    const id = await addProduct(coffee, 'Latte');
    const action = (verb) => request(app).post(`/api/v1/catalog/products/${id}/${verb}`).set(headers);
    const menuNames = async () => (await request(app).get('/api/v1/menu/products')).body.data.products.map((p) => p.name);
    const ownerNames = async (query = '') => (await request(app).get(`/api/v1/catalog/products${query}`).set(headers))
      .body.data.products.map((p) => p.name);

    const archived = await action('archive');
    expect(archived.status).toBe(200);
    expect(archived.body.data.product).toMatchObject({ isArchived: true, archivedAt: expect.any(String) });
    expect(await menuNames()).toEqual([]);
    expect(await ownerNames()).toEqual([]);
    expect(await ownerNames('?includeArchived=true')).toEqual(['Latte']);
    expect((await action('archive')).status).toBe(200);

    const restored = await action('restore');
    expect(restored.body.data.product).toMatchObject({ isArchived: false, archivedAt: null });
    expect(await menuNames()).toEqual(['Latte']);
    expect((await action('restore')).status).toBe(200);

    const actions = await db('audit_logs').whereIn('action', ['product.archive', 'product.restore']).orderBy('id');
    expect(actions.map((a) => a.action)).toEqual(['product.archive', 'product.restore']);
  });

  it('refuses to restore a product whose name was taken meanwhile, and 404s on unknown ids', async () => {
    const { headers } = await loginAs('owner');
    const coffee = await addCategory('Coffee');
    const old = await addProduct(coffee, 'Latte', { archived_at: new Date() });
    await addProduct(coffee, 'Latte');

    const res = await request(app).post(`/api/v1/catalog/products/${old}/restore`).set(headers);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRODUCT_NAME_TAKEN');
    expect((await request(app).post('/api/v1/catalog/products/99999/archive').set(headers)).status).toBe(404);
  });

  it('lists products by category for the owner, including sold-out and inactive-category ones', async () => {
    const { headers } = await loginAs('owner');
    const coffee = await addCategory('Coffee');
    const seasonal = await addCategory('Seasonal', { is_active: false });
    await addProduct(coffee, 'Americano', { is_available: false });
    await addProduct(seasonal, 'Pumpkin Spice');

    const all = await request(app).get('/api/v1/catalog/products').set(headers);
    expect(all.body.data.products.map((p) => p.name)).toEqual(['Americano', 'Pumpkin Spice']);
    const one = await request(app).get(`/api/v1/catalog/products?categoryId=${seasonal}`).set(headers);
    expect(one.body.data.products.map((p) => p.name)).toEqual(['Pumpkin Spice']);
    expect(one.body.data.products[0]).toHaveProperty('createdAt');
  });
});
