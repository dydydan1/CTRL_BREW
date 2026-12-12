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

const addGroup = async (name, extra = {}) => (
  await db('option_groups').insert({ name, selection_type: 'single', max_select: 1, ...extra })
)[0];
const addChoice = async (groupId, name, extra = {}) => (
  await db('option_choices').insert({ option_group_id: groupId, name, ...extra })
)[0];
const addProduct = async (name, extra = {}) => {
  const category = (await db('categories').first('id'))?.id ?? (await db('categories').insert({ name: 'Coffee' }))[0];
  return (await db('products').insert({ category_id: category, name, base_price_centavos: 10000, ...extra }))[0];
};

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

describe('access to the option endpoints', () => {
  it('needs a login and the catalog.manage permission (owner only)', async () => {
    const group = await addGroup('Size');
    const choice = await addChoice(group, 'Large');
    const product = await addProduct('Latte');
    const calls = (headers = {}) => [
      request(app).get('/api/v1/catalog/option-groups').set(headers),
      request(app).post('/api/v1/catalog/option-groups').set(headers).send({ name: 'Milk', selectionType: 'single' }),
      request(app).patch(`/api/v1/catalog/option-groups/${group}`).set(headers).send({ name: 'Sizes' }),
      request(app).post(`/api/v1/catalog/option-groups/${group}/choices`).set(headers).send({ name: 'Small' }),
      request(app).patch(`/api/v1/catalog/option-choices/${choice}`).set(headers).send({ name: 'XL' }),
      request(app).get(`/api/v1/catalog/products/${product}`).set(headers),
      request(app).put(`/api/v1/catalog/products/${product}/option-groups`).set(headers).send({ optionGroupIds: [group] }),
    ];

    for (const res of await Promise.all(calls())) expect(res.status).toBe(401);
    for (const role of ['customer', 'staff']) {
      const { headers } = await loginAs(role);
      for (const res of await Promise.all(calls(headers))) expect(res.status, role).toBe(403);
    }
    expect(await db('option_groups')).toHaveLength(1);
    expect(await db('product_option_groups')).toHaveLength(0);
  });
});

describe('option groups', () => {
  const create = (headers, body) => request(app).post('/api/v1/catalog/option-groups').set(headers).send(body);

  it('creates a single-choice group, derives its limits, and writes an audit entry', async () => {
    const { id: ownerId, headers } = await loginAs('owner');

    const optional = await create(headers, { name: '  Sugar level ', selectionType: 'single' });
    expect(optional.status).toBe(201);
    expect(optional.body.data.optionGroup).toMatchObject({
      name: 'Sugar level', selectionType: 'single', isRequired: false, minSelect: 0, maxSelect: 1, choices: [],
    });

    const required = await create(headers, { name: 'Size', selectionType: 'single', isRequired: true });
    expect(required.body.data.optionGroup).toMatchObject({ isRequired: true, minSelect: 1, maxSelect: 1 });

    const audit = await db('audit_logs').where({ action: 'option_group.create' }).orderBy('id').first();
    expect(audit).toMatchObject({ actor_user_id: ownerId, entity_type: 'option_group' });
    expect(audit.metadata).toEqual({ name: 'Sugar level', selectionType: 'single' });
  });

  it('creates multiple-choice groups with defaults and with a minimum and maximum', async () => {
    const { headers } = await loginAs('owner');
    const addons = await create(headers, { name: 'Add-ons', selectionType: 'multiple' });
    expect(addons.body.data.optionGroup).toMatchObject({ isRequired: false, minSelect: 0, maxSelect: null });

    const toppings = await create(headers, { name: 'Toppings', selectionType: 'multiple', isRequired: true, maxSelect: 3 });
    expect(toppings.body.data.optionGroup).toMatchObject({ isRequired: true, minSelect: 1, maxSelect: 3 });

    const two = await create(headers, { name: 'Pick two', selectionType: 'multiple', isRequired: true, minSelect: 2, maxSelect: 2 });
    expect(two.body.data.optionGroup).toMatchObject({ minSelect: 2, maxSelect: 2 });
  });

  it('rejects settings that do not fit together, and unknown fields', async () => {
    const { headers } = await loginAs('owner');
    const bad = [
      {}, { name: 'X' }, { name: 'X', selectionType: 'many' }, { name: '  ', selectionType: 'single' },
      { name: 'X', selectionType: 'single', minSelect: 1 },
      { name: 'X', selectionType: 'single', maxSelect: 2 },
      { name: 'X', selectionType: 'multiple', isRequired: true, minSelect: 0 },
      { name: 'X', selectionType: 'multiple', minSelect: 2 },
      { name: 'X', selectionType: 'multiple', isRequired: true, minSelect: 3, maxSelect: 2 },
      { name: 'X', selectionType: 'multiple', maxSelect: 0 },
      { name: 'X', selectionType: 'single', price: 100 },
    ];
    for (const body of bad) {
      const res = await create(headers, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(await db('option_groups')).toHaveLength(0);
  });

  it('refuses a duplicate group name, ignoring case', async () => {
    const { headers } = await loginAs('owner');
    await addGroup('Size');
    const res = await create(headers, { name: 'SIZE', selectionType: 'single' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OPTION_GROUP_NAME_TAKEN');
  });

  it('updates a group, keeping its limits unless the change touches how it is picked', async () => {
    const { headers } = await loginAs('owner');
    const id = await addGroup('Toppings', { selection_type: 'multiple', is_required: true, min_select: 2, max_select: 4 });
    const patch = (body) => request(app).patch(`/api/v1/catalog/option-groups/${id}`).set(headers).send(body);

    expect((await patch({ name: 'Extra toppings' })).body.data.optionGroup)
      .toMatchObject({ name: 'Extra toppings', isRequired: true, minSelect: 2, maxSelect: 4 });

    expect((await patch({ maxSelect: null })).body.data.optionGroup).toMatchObject({ minSelect: 2, maxSelect: null });
    expect((await patch({ isRequired: false })).body.data.optionGroup).toMatchObject({ isRequired: false, minSelect: 0, maxSelect: null });
    expect((await patch({ isRequired: true, minSelect: 2, maxSelect: 5 })).body.data.optionGroup)
      .toMatchObject({ isRequired: true, minSelect: 2, maxSelect: 5 });

    const single = await patch({ selectionType: 'single' });
    expect(single.body.data.optionGroup).toMatchObject({ selectionType: 'single', isRequired: true, minSelect: 1, maxSelect: 1 });
    const multiple = await patch({ selectionType: 'multiple' });
    expect(multiple.body.data.optionGroup).toMatchObject({ selectionType: 'multiple', minSelect: 1, maxSelect: null });

    expect((await patch({ selectionType: 'single', maxSelect: 3 })).status).toBe(400);
    expect((await patch({ minSelect: 0 })).status).toBe(400);
    expect(await db('audit_logs').where({ action: 'option_group.update' }).count({ n: '*' }).first()).toMatchObject({ n: 6 });
  });

  it('answers 404, 400 and 409 for unknown, malformed and clashing updates', async () => {
    const { headers } = await loginAs('owner');
    await addGroup('Size');
    const id = await addGroup('Milk');
    const patch = (path, body) => request(app).patch(`/api/v1/catalog/option-groups/${path}`).set(headers).send(body);

    expect((await patch('99999', { name: 'x' })).body.error.code).toBe('OPTION_GROUP_NOT_FOUND');
    expect((await patch('abc', { name: 'x' })).status).toBe(400);
    expect((await patch(String(id), {})).status).toBe(400);
    expect((await patch(String(id), { name: 'size' })).body.error.code).toBe('OPTION_GROUP_NAME_TAKEN');
    expect((await db('option_groups').where({ id }).first()).name).toBe('Milk');
  });

  it('lists groups with their choices in order', async () => {
    const { headers } = await loginAs('owner');
    const size = await addGroup('Size', { is_required: true, min_select: 1 });
    await addChoice(size, 'Large', { price_delta_centavos: 2000, sort_order: 1 });
    await addChoice(size, 'Regular', { sort_order: 0 });
    await addChoice(size, 'Jumbo', { is_available: false, sort_order: 2 });
    await addGroup('Add-ons', { selection_type: 'multiple', max_select: null });

    const res = await request(app).get('/api/v1/catalog/option-groups').set(headers);
    expect(res.status).toBe(200);
    expect(res.body.data.optionGroups.map((g) => g.name)).toEqual(['Add-ons', 'Size']);
    expect(res.body.data.optionGroups[1].choices).toEqual([
      { id: expect.any(Number), name: 'Regular', priceDeltaCentavos: 0, isAvailable: true, sortOrder: 0 },
      { id: expect.any(Number), name: 'Large', priceDeltaCentavos: 2000, isAvailable: true, sortOrder: 1 },
      { id: expect.any(Number), name: 'Jumbo', priceDeltaCentavos: 0, isAvailable: false, sortOrder: 2 },
    ]);
  });
});

describe('option choices', () => {
  it('adds choices at the end with a default charge of 0, and writes an audit entry', async () => {
    const { headers } = await loginAs('owner');
    const group = await addGroup('Milk');
    const add = (body) => request(app).post(`/api/v1/catalog/option-groups/${group}/choices`).set(headers).send(body);

    const whole = await add({ name: ' Whole milk ' });
    expect(whole.status).toBe(201);
    expect(whole.body.data.choice).toMatchObject({ name: 'Whole milk', priceDeltaCentavos: 0, isAvailable: true, sortOrder: 0 });
    const oat = await add({ name: 'Oat milk', priceDeltaCentavos: 2500 });
    expect(oat.body.data.choice).toMatchObject({ priceDeltaCentavos: 2500, sortOrder: 1 });
    expect((await add({ name: 'Almond', isAvailable: false, sortOrder: 9 })).body.data.choice).toMatchObject({ isAvailable: false, sortOrder: 9 });

    const audit = await db('audit_logs').where({ action: 'option_choice.create' }).orderBy('id').offset(1).first();
    expect(audit.metadata).toEqual({ groupId: group, name: 'Oat milk', priceDeltaCentavos: 2500 });
  });

  it('validates a new choice and refuses duplicates within a group only', async () => {
    const { headers } = await loginAs('owner');
    const milk = await addGroup('Milk');
    const size = await addGroup('Size');
    await addChoice(milk, 'Regular');
    const add = (group, body) => request(app).post(`/api/v1/catalog/option-groups/${group}/choices`).set(headers).send(body);

    for (const body of [{}, { name: '  ' }, { name: 'x'.repeat(61) }, { name: 'A', priceDeltaCentavos: -1 },
      { name: 'A', priceDeltaCentavos: 15.5 }, { name: 'A', priceDeltaCentavos: '100' }, { name: 'A', priceDeltaCentavos: 1_000_001 },
      { name: 'A', extra: true }]) {
      expect((await add(milk, body)).status, JSON.stringify(body)).toBe(400);
    }
    const dup = await add(milk, { name: 'REGULAR' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CHOICE_NAME_TAKEN');
    expect((await add(size, { name: 'Regular' })).status).toBe(201);
    expect((await add(99999, { name: 'Regular' })).body.error.code).toBe('OPTION_GROUP_NOT_FOUND');
  });

  it('updates a choice, recording the charge change, and can switch it off', async () => {
    const { headers } = await loginAs('owner');
    const group = await addGroup('Milk');
    const id = await addChoice(group, 'Oat', { price_delta_centavos: 2500 });
    await addChoice(group, 'Soy');
    const patch = (body, target = id) => request(app).patch(`/api/v1/catalog/option-choices/${target}`).set(headers).send(body);

    const res = await patch({ name: 'Oat milk', priceDeltaCentavos: 3000, isAvailable: false, sortOrder: 5 });
    expect(res.body.data.choice).toMatchObject({ name: 'Oat milk', priceDeltaCentavos: 3000, isAvailable: false, sortOrder: 5 });

    const audit = await db('audit_logs').where({ action: 'option_choice.update' }).first();
    expect(audit.metadata).toEqual({
      fields: ['name', 'price_delta_centavos', 'is_available', 'sort_order'],
      priceDeltaCentavos: { from: 2500, to: 3000 },
      isAvailable: false,
    });

    expect((await patch({ name: 'soy' })).body.error.code).toBe('CHOICE_NAME_TAKEN');
    expect((await patch({ name: 'x' }, 99999)).body.error.code).toBe('CHOICE_NOT_FOUND');
    expect((await patch({}, id)).status).toBe(400);
    expect((await patch({ priceDeltaCentavos: -5 })).status).toBe(400);
    expect((await patch({ name: 'x' }, 'abc')).status).toBe(400);
  });
});

describe('option groups on a product', () => {
  const put = (headers, productId, optionGroupIds) => request(app)
    .put(`/api/v1/catalog/products/${productId}/option-groups`).set(headers).send({ optionGroupIds });

  it('attaches groups in the given order, replaces them, and clears them', async () => {
    const { id: ownerId, headers } = await loginAs('owner');
    const size = await addGroup('Size', { is_required: true, min_select: 1 });
    const milk = await addGroup('Milk');
    const addons = await addGroup('Add-ons', { selection_type: 'multiple', max_select: null });
    await addChoice(size, 'Large', { price_delta_centavos: 2000 });
    const product = await addProduct('Latte');

    const first = await put(headers, product, [milk, size]);
    expect(first.status).toBe(200);
    expect(first.body.data.product.optionGroups.map((g) => g.name)).toEqual(['Milk', 'Size']);
    expect(first.body.data.product.optionGroups[1].choices[0]).toMatchObject({ name: 'Large', priceDeltaCentavos: 2000 });

    const second = await put(headers, product, [addons, size]);
    expect(second.body.data.product.optionGroups.map((g) => g.name)).toEqual(['Add-ons', 'Size']);
    expect(await db('product_option_groups').where({ product_id: product })).toHaveLength(2);

    const detail = await request(app).get(`/api/v1/catalog/products/${product}`).set(headers);
    expect(detail.body.data.product).toMatchObject({ name: 'Latte', isArchived: false });
    expect(detail.body.data.product.optionGroups.map((g) => g.name)).toEqual(['Add-ons', 'Size']);

    expect((await put(headers, product, [])).body.data.product.optionGroups).toEqual([]);
    const audit = await db('audit_logs').where({ action: 'product.option_groups_set' }).orderBy('id').first();
    expect(audit).toMatchObject({ actor_user_id: ownerId, entity_id: String(product) });
    expect(audit.metadata).toEqual({ optionGroupIds: [milk, size] });
  });

  it('refuses unknown or repeated groups, unknown and archived products', async () => {
    const { headers } = await loginAs('owner');
    const size = await addGroup('Size');
    const product = await addProduct('Latte');
    const archived = await addProduct('Old', { archived_at: new Date() });

    const unknown = await put(headers, product, [size, 99999]);
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details[0].path).toBe('optionGroupIds');
    expect((await put(headers, product, [size, size])).status).toBe(400);
    expect((await put(headers, product, 'size')).status).toBe(400);
    expect((await put(headers, 99999, [size])).body.error.code).toBe('PRODUCT_NOT_FOUND');
    expect((await put(headers, archived, [size])).body.error.code).toBe('PRODUCT_ARCHIVED');
    expect(await db('product_option_groups')).toHaveLength(0);
    expect((await request(app).get('/api/v1/catalog/products/99999').set(headers)).status).toBe(404);
  });

  it('shows a product\'s options and charges on the public menu, sold-out choices included', async () => {
    const { headers } = await loginAs('owner');
    const size = await addGroup('Size', { is_required: true, min_select: 1 });
    await addChoice(size, 'Regular', { sort_order: 0 });
    await addChoice(size, 'Large', { price_delta_centavos: 2000, sort_order: 1 });
    await addChoice(size, 'Jumbo', { price_delta_centavos: 4000, sort_order: 2, is_available: false });
    const product = await addProduct('Latte');
    await put(headers, product, [size]);

    const res = await request(app).get(`/api/v1/menu/products/${product}`);
    expect(res.status).toBe(200);
    expect(res.body.data.product.optionGroups).toEqual([{
      id: size, name: 'Size', selectionType: 'single', isRequired: true, minSelect: 1, maxSelect: 1,
      choices: [
        { id: expect.any(Number), name: 'Regular', priceDeltaCentavos: 0, isAvailable: true, sortOrder: 0 },
        { id: expect.any(Number), name: 'Large', priceDeltaCentavos: 2000, isAvailable: true, sortOrder: 1 },
        { id: expect.any(Number), name: 'Jumbo', priceDeltaCentavos: 4000, isAvailable: false, sortOrder: 2 },
      ],
    }]);

    const list = await request(app).get('/api/v1/menu/products');
    expect(list.body.data.products[0].optionGroups).toBeUndefined();
  });
});
