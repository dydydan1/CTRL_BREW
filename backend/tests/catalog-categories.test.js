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

const insertCategory = (name, extra = {}) => db('categories').insert({ name, ...extra });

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

describe('GET /api/v1/menu/categories (public)', () => {
  it('needs no login and lists only active categories in menu order', async () => {
    await insertCategory('Pastries', { sort_order: 2 });
    await insertCategory('Coffee', { sort_order: 0 });
    await insertCategory('Seasonal', { sort_order: 1, is_active: false });
    await insertCategory('Tea', { sort_order: 1 });

    const res = await request(app).get('/api/v1/menu/categories');
    expect(res.status).toBe(200);
    expect(res.body.data.categories.map((c) => c.name)).toEqual(['Coffee', 'Tea', 'Pastries']);
    expect(res.body.data.categories[0]).toEqual({ id: expect.any(Number), name: 'Coffee', sortOrder: 0 });
  });

  it('returns an empty list when there are no categories', async () => {
    const res = await request(app).get('/api/v1/menu/categories');
    expect(res.body.data.categories).toEqual([]);
  });
});

describe('access to /api/v1/catalog/categories', () => {
  it('needs a login and the catalog.manage permission (owner only)', async () => {
    const calls = (headers = {}) => [
      request(app).get('/api/v1/catalog/categories').set(headers),
      request(app).post('/api/v1/catalog/categories').set(headers).send({ name: 'Coffee' }),
      request(app).patch('/api/v1/catalog/categories/1').set(headers).send({ name: 'Tea' }),
    ];

    for (const res of await Promise.all(calls())) expect(res.status).toBe(401);

    for (const role of ['customer', 'staff']) {
      const { headers } = await loginAs(role);
      for (const res of await Promise.all(calls(headers))) {
        expect(res.status, role).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    }
    expect(await db('categories')).toHaveLength(0);
  });
});

describe('owner category management', () => {
  it('lists every category, inactive ones too', async () => {
    const { headers } = await loginAs('owner');
    await insertCategory('Coffee', { sort_order: 0 });
    await insertCategory('Seasonal', { sort_order: 1, is_active: false });

    const res = await request(app).get('/api/v1/catalog/categories').set(headers);
    expect(res.status).toBe(200);
    expect(res.body.data.categories).toMatchObject([
      { name: 'Coffee', isActive: true },
      { name: 'Seasonal', isActive: false },
    ]);
  });

  it('creates a category at the end of the menu and writes an audit entry', async () => {
    const { id: ownerId, headers } = await loginAs('owner');
    const create = (body) => request(app).post('/api/v1/catalog/categories').set(headers).send(body);

    const first = await create({ name: '  Coffee ' });
    expect(first.status).toBe(201);
    expect(first.body.data.category).toMatchObject({ name: 'Coffee', sortOrder: 0, isActive: true });

    const second = await create({ name: 'Tea', isActive: false });
    expect(second.body.data.category).toMatchObject({ sortOrder: 1, isActive: false });

    const placed = await create({ name: 'Pastries', sortOrder: 7 });
    expect(placed.body.data.category.sortOrder).toBe(7);

    const audit = await db('audit_logs').where({ action: 'category.create' }).orderBy('id').first();
    expect(audit).toMatchObject({
      actor_user_id: ownerId, actor_role: 'owner', entity_type: 'category', entity_id: String(first.body.data.category.id),
    });
    expect(audit.metadata).toEqual({ name: 'Coffee' });
  });

  it('refuses a duplicate name, ignoring case', async () => {
    const { headers } = await loginAs('owner');
    await insertCategory('Coffee');
    const res = await request(app).post('/api/v1/catalog/categories').set(headers).send({ name: 'COFFEE' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CATEGORY_NAME_TAKEN');
    expect(await db('categories')).toHaveLength(1);
    expect(await db('audit_logs').where({ action: 'category.create' })).toHaveLength(0);
  });

  it('validates the body', async () => {
    const { headers } = await loginAs('owner');
    const bodies = [
      {}, { name: '   ' }, { name: 'x'.repeat(61) }, { name: 'Coffee', sortOrder: -1 }, { name: 'Coffee', sortOrder: 1.5 },
      { name: 'Coffee', isActive: 'yes' }, { name: 'Coffee', price: 100 },
    ];
    for (const body of bodies) {
      const res = await request(app).post('/api/v1/catalog/categories').set(headers).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(await db('categories')).toHaveLength(0);
  });

  it('renames, reorders and deactivates; a deactivated category leaves the public menu', async () => {
    const { id: ownerId, headers } = await loginAs('owner');
    const [id] = await insertCategory('Cofee');
    const patch = (body) => request(app).patch(`/api/v1/catalog/categories/${id}`).set(headers).send(body);

    expect((await patch({ name: 'Coffee', sortOrder: 3 })).body.data.category).toMatchObject({ name: 'Coffee', sortOrder: 3 });

    const off = await patch({ isActive: false });
    expect(off.body.data.category.isActive).toBe(false);
    expect((await request(app).get('/api/v1/menu/categories')).body.data.categories).toEqual([]);

    expect((await patch({ isActive: true })).body.data.category.isActive).toBe(true);
    expect((await request(app).get('/api/v1/menu/categories')).body.data.categories).toHaveLength(1);

    const audits = await db('audit_logs').where({ action: 'category.update', actor_user_id: ownerId }).orderBy('id');
    expect(audits.map((a) => a.metadata)).toEqual([
      { fields: ['name', 'sort_order'] },
      { fields: ['is_active'], isActive: false },
      { fields: ['is_active'], isActive: true },
    ]);
  });

  it('refuses a rename to an existing name and leaves the category unchanged', async () => {
    const { headers } = await loginAs('owner');
    await insertCategory('Coffee');
    const [id] = await insertCategory('Tea');
    const res = await request(app).patch(`/api/v1/catalog/categories/${id}`).set(headers).send({ name: 'coffee' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CATEGORY_NAME_TAKEN');
    expect((await db('categories').where({ id }).first('name')).name).toBe('Tea');
  });

  it('answers 404 for an unknown category and 400 for a bad id or empty update', async () => {
    const { headers } = await loginAs('owner');
    const [id] = await insertCategory('Coffee');
    const patch = (path, body) => request(app).patch(`/api/v1/catalog/categories/${path}`).set(headers).send(body);

    const missing = await patch('9999', { name: 'Tea' });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('CATEGORY_NOT_FOUND');
    expect((await patch('abc', { name: 'Tea' })).status).toBe(400);
    expect((await patch('0', { name: 'Tea' })).status).toBe(400);
    expect((await patch(String(id), {})).status).toBe(400);
    expect((await patch(String(id), { id: 5 })).status).toBe(400);
  });
});
