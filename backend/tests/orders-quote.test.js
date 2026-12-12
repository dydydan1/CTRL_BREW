import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const quote = (body) => request(app).post('/api/v1/orders/quote').send(body);

// Direct DB write (the API rejects open == close): 00:00 to 00:00 means open all day.
const openAllDay = () => db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
const hoursFromNow = (h) => new Date(Date.now() + h * 3_600_000).toISOString();

let latte; let oat; let shot; let sugar; let milk; let extras; let soldOutChoice;

async function seed() {
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  [milk] = await db('option_groups').insert({ name: 'Milk', selection_type: 'single', is_required: true, min_select: 1, max_select: 1 });
  [extras] = await db('option_groups').insert({ name: 'Extras', selection_type: 'multiple', is_required: false, min_select: 0, max_select: 2 });
  [oat] = await db('option_choices').insert({ option_group_id: milk, name: 'Oat', price_delta_centavos: 2000 });
  [shot] = await db('option_choices').insert({ option_group_id: extras, name: 'Extra shot', price_delta_centavos: 3000 });
  [sugar] = await db('option_choices').insert({ option_group_id: extras, name: 'Syrup', price_delta_centavos: 1500, sort_order: 1 });
  [soldOutChoice] = await db('option_choices').insert({ option_group_id: extras, name: 'Sprinkles', price_delta_centavos: 500, is_available: false, sort_order: 2 });
  await db('product_option_groups').insert([
    { product_id: latte, option_group_id: milk, sort_order: 0 },
    { product_id: latte, option_group_id: extras, sort_order: 1 },
  ]);
}

async function clean() {
  await db('product_option_groups').del();
  await db('option_choices').del();
  await db('option_groups').del();
  await db('products').del();
  await db('categories').del();
  await db('operating_hours').update({ is_open: true, open_time: '08:00:00', close_time: '20:00:00' });
}

beforeEach(async () => {
  await clean();
  await seed();
  await openAllDay();
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const cart = (selections, extra = {}) => ({
  orderType: 'takeout',
  items: [{ productId: latte, quantity: 2, selections, ...extra }],
});
const oatOnly = () => [{ optionGroupId: milk, choiceIds: [oat] }]; // a function: ids exist only after seeding

describe('POST /orders/quote pricing', () => {
  it('prices from the database: base + choices, times quantity, no login needed', async () => {
    const res = await quote(cart([...oatOnly(), { optionGroupId: extras, choiceIds: [shot, sugar] }]));
    expect(res.status).toBe(200);
    const line = res.body.data.items[0];
    expect(line).toMatchObject({ name: 'Latte', quantity: 2, unitPriceCentavos: 18500, lineTotalCentavos: 37000 });
    expect(line.selections.map((s) => s.optionGroupName)).toEqual(['Milk', 'Extras']);
    expect(res.body.data).toMatchObject({ subtotalCentavos: 37000, totalCentavos: 37000, requiresReview: false, scheduledFor: null });
  });

  it('adds up several lines', async () => {
    const res = await quote({ orderType: 'dine_in', items: [
      { productId: latte, quantity: 1, selections: oatOnly() },
      { productId: latte, quantity: 3, selections: oatOnly() },
    ] });
    expect(res.body.data.totalCentavos).toBe(14000 + 3 * 14000);
  });

  it('ignores any price the app tries to send', async () => {
    const res = await quote(cart(oatOnly(), { unitPriceCentavos: 1 }));
    expect(res.status).toBe(400);
  });
});

describe('POST /orders/quote availability and options', () => {
  it('refuses a sold-out, archived or unknown product', async () => {
    await db('products').where({ id: latte }).update({ is_available: false });
    let res = await quote(cart(oatOnly()));
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'PRODUCT_UNAVAILABLE', details: [{ itemIndex: 0 }] });

    await db('products').where({ id: latte }).update({ is_available: true, archived_at: new Date() });
    expect((await quote(cart(oatOnly()))).body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await quote({ orderType: 'takeout', items: [{ productId: 999999, quantity: 1 }] })).body.error.code).toBe('PRODUCT_UNAVAILABLE');
  });

  it('refuses a sold-out choice', async () => {
    const res = await quote(cart([...oatOnly(), { optionGroupId: extras, choiceIds: [soldOutChoice] }]));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CHOICE_UNAVAILABLE');
  });

  it('enforces required, minimum, maximum and valid choices', async () => {
    const code = async (selections) => (await quote(cart(selections))).body.error?.code;
    expect(await code([])).toBe('INVALID_SELECTION'); // required milk missing
    expect(await code([{ optionGroupId: milk, choiceIds: [oat, oat] }])).toBe('INVALID_SELECTION'); // twice
    expect(await code([...oatOnly(), { optionGroupId: extras, choiceIds: [shot, sugar, soldOutChoice] }])).toBe('INVALID_SELECTION'); // over max 2
    expect(await code([...oatOnly(), { optionGroupId: extras, choiceIds: [oat] }])).toBe('INVALID_SELECTION'); // choice from another group
    expect(await code([...oatOnly(), { optionGroupId: 999999, choiceIds: [] }])).toBe('INVALID_SELECTION'); // group not on product
    expect(await code([...oatOnly(), ...oatOnly()])).toBe('INVALID_SELECTION'); // group sent twice
  });

  it('validates the request shape', async () => {
    expect((await quote({ orderType: 'delivery', items: [] })).status).toBe(400);
    expect((await quote({ orderType: 'takeout', items: [] })).status).toBe(400);
    expect((await quote({ orderType: 'takeout', items: [{ productId: latte, quantity: 0 }] })).status).toBe(400);
    expect((await quote({ orderType: 'takeout', scheduledFor: 'tomorrow', items: [{ productId: latte, quantity: 1 }] })).status).toBe(400);
  });
});

describe('POST /orders/quote timing', () => {
  it('refuses an immediate order while the shop is closed', async () => {
    await db('operating_hours').update({ is_open: false, open_time: null, close_time: null });
    const res = await quote(cart(oatOnly()));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SHOP_CLOSED');
  });

  it('accepts a scheduled order and marks it for shop review', async () => {
    const scheduledFor = hoursFromNow(48);
    const res = await quote({ ...cart(oatOnly()), scheduledFor });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ requiresReview: true, scheduledFor });
  });

  it('applies the lead time, the maximum days ahead and the hours', async () => {
    expect((await quote({ ...cart(oatOnly()), scheduledFor: hoursFromNow(0.1) })).body.error.code).toBe('SCHEDULE_TOO_SOON');
    expect((await quote({ ...cart(oatOnly()), scheduledFor: hoursFromNow(24 * 8) })).body.error.code).toBe('SCHEDULE_TOO_FAR');
    await db('operating_hours').update({ is_open: false, open_time: null, close_time: null });
    expect((await quote({ ...cart(oatOnly()), scheduledFor: hoursFromNow(48) })).body.error.code).toBe('SHOP_CLOSED');
  });
});
