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

async function loginAs(role, email = `${role}@example.com`) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date(),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}

let latte; let milk; let oat;
async function seed() {
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  [milk] = await db('option_groups').insert({ name: 'Milk', selection_type: 'single', is_required: true, min_select: 1, max_select: 1 });
  [oat] = await db('option_choices').insert({ option_group_id: milk, name: 'Oat', price_delta_centavos: 2000 });
  await db('product_option_groups').insert({ product_id: latte, option_group_id: milk, sort_order: 0 });
}

async function clean() {
  await db('reward_redemptions').del();
  await db('points_transactions').del();
  await db('payments').del();
  await db('order_time_proposals').del();
  await db('payments').del();
  await db('order_status_history').del();
  await db('order_item_options').del();
  await db('order_items').del();
  await db('orders').del();
  await db('order_counters').del();
  await db('product_option_groups').del();
  await db('option_choices').del();
  await db('option_groups').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('users').del();
  await db('operating_hours').update({ is_open: true, open_time: '08:00:00', close_time: '20:00:00' });
}

const line = (note) => ({ productId: latte, quantity: 1, selections: [{ optionGroupId: milk, choiceIds: [oat] }], ...(note === undefined ? {} : { note }) });
const place = (headers, items) => request(app).post('/api/v1/orders').set(headers).send({ orderType: 'takeout', clientRequestId: randomUUID(), items });

beforeEach(async () => {
  await clean();
  await seed();
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

describe('notes on order lines', () => {
  it('are echoed by the quote, kept on the order, and shown to the customer and to staff', async () => {
    const customer = await loginAs('customer');
    const staff = await loginAs('staff');
    const quote = await request(app).post('/api/v1/orders/quote').send({ orderType: 'takeout', items: [line('Less ice, please'), line()] });
    expect(quote.status).toBe(200);
    expect(quote.body.data.items.map((i) => i.note)).toEqual(['Less ice, please', null]);

    const res = await place(customer, [line('  Less ice, please  '), line()]);
    expect(res.status).toBe(201);
    expect(res.body.data.items.map((i) => i.note)).toEqual(['Less ice, please', null]);
    expect(await db('order_items').orderBy('id').pluck('note')).toEqual(['Less ice, please', null]);
    const queue = await request(app).get(`/api/v1/queue/orders/${res.body.data.id}`).set(staff);
    expect(queue.body.data.items[0].note).toBe('Less ice, please');
    const mine = await request(app).get(`/api/v1/orders/${res.body.data.id}`).set(customer);
    expect(mine.body.data.items[0].note).toBe('Less ice, please');
  });

  it('are limited to 140 plain characters and cannot change the price or other fields', async () => {
    const customer = await loginAs('customer');
    expect((await place(customer, [line('x'.repeat(141))])).status).toBe(400);
    expect((await place(customer, [line('x'.repeat(140))])).status).toBe(201);
    expect((await place(customer, [line('')])).status).toBe(400);
    expect((await place(customer, [line('   ')])).status).toBe(400);
    expect((await place(customer, [line('line one\nline two')])).status).toBe(400);
    expect((await place(customer, [line('free please <script>alert(1)</script>')])).body.data.totalCentavos).toBe(14000); // stored as text, price unchanged
    expect((await place(customer, [{ ...line('ok'), notes: 'typo' }])).status).toBe(400); // unknown field
  });
});
