import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';
import { localDate } from '../src/modules/settings/schedule.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;
let latte;

const manilaDate = (offsetDays) => localDate(new Date(Date.now() + offsetDays * 86_400_000), 'Asia/Manila');
async function loginAs(role) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  await db('users').insert({ role_id: roleRow.id, full_name: `Test ${role}`, email: `${role}@example.com`, password_hash: passwordHash, email_verified_at: new Date() });
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}
async function reset() {
  await db('special_days').del();
  await db('audit_logs').del();
  await db('refresh_tokens').del();
  await db('users').del();
  await db('products').del();
  await db('categories').del();
  await db('operating_hours').update({ is_open: true, open_time: '08:00:00', close_time: '20:00:00' });
}
beforeEach(async () => {
  await reset();
  const [category] = await db('categories').insert({ name: 'Coffee' });
  [latte] = await db('products').insert({ category_id: category, name: 'Latte', base_price_centavos: 12000 });
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' }); // normally open all day
});
afterAll(async () => { await reset(); await db.destroy(); });

const put = (headers, date, body) => request(app).put(`/api/v1/settings/special-days/${date}`).set(headers).send(body);
// Noon Manila on a date, as an ISO time the quote accepts.
const noon = (date) => new Date(`${date}T12:00:00+08:00`).toISOString();
const quoteFor = (date) => request(app).post('/api/v1/orders/quote').send({ orderType: 'takeout', scheduledFor: noon(date), items: [{ productId: latte, quantity: 1, selections: [] }] });

describe('special days', () => {
  it('only the owner may change them; staff may read, the public sees them', async () => {
    const date = manilaDate(3);
    const body = { isOpen: false, reason: 'Holiday' };
    expect((await request(app).put(`/api/v1/settings/special-days/${date}`).send(body)).status).toBe(401);
    expect((await put(await loginAs('customer'), date, body)).status).toBe(403);
    expect((await put(await loginAs('staff'), date, body)).status).toBe(403);
    expect((await put(await loginAs('owner'), date, body)).status).toBe(200);
    expect((await request(app).get('/api/v1/business')).body.data.specialDays).toEqual([{ date, isOpen: false, openTime: null, closeTime: null, reason: 'Holiday' }]);
  });

  it('a closed date refuses scheduled orders for it, and removing it brings them back', async () => {
    const owner = await loginAs('owner');
    const date = manilaDate(3);
    expect((await quoteFor(date)).status).toBe(200);
    await put(owner, date, { isOpen: false, reason: 'Christmas' });
    const closed = await quoteFor(date);
    expect(closed.status).toBe(422);
    expect(closed.body.error.code).toBe('SHOP_CLOSED');
    expect((await quoteFor(manilaDate(4))).status).toBe(200);
    expect((await request(app).delete(`/api/v1/settings/special-days/${date}`).set(owner)).status).toBe(200);
    expect((await quoteFor(date)).status).toBe(200);
    expect((await request(app).delete(`/api/v1/settings/special-days/${date}`).set(owner)).status).toBe(404);
  });

  it('special hours replace the normal hours for that date, and setting a date again replaces it', async () => {
    const owner = await loginAs('owner');
    const date = manilaDate(3);
    await put(owner, date, { isOpen: true, openTime: '14:00', closeTime: '18:00', reason: 'Afternoon only' });
    expect((await quoteFor(date)).body.error?.code).toBe('SHOP_CLOSED'); // noon is before 14:00
    await put(owner, date, { isOpen: true, openTime: '10:00', closeTime: '16:00', reason: 'Changed' });
    expect((await quoteFor(date)).status).toBe(200);
    const list = (await request(app).get('/api/v1/settings').set(owner)).body.data.specialDays;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ openTime: '10:00', closeTime: '16:00', reason: 'Changed' });
  });

  it('refuses past dates, bad dates and incomplete hours, and audits changes', async () => {
    const owner = await loginAs('owner');
    expect((await put(owner, manilaDate(-1), { isOpen: false, reason: 'x' })).body.error.code).toBe('DATE_IN_PAST');
    expect((await put(owner, '2026-02-30', { isOpen: false, reason: 'x' })).status).toBe(400);
    expect((await put(owner, 'tomorrow', { isOpen: false, reason: 'x' })).status).toBe(400);
    expect((await put(owner, manilaDate(2), { isOpen: true, reason: 'x' })).status).toBe(400);
    expect((await put(owner, manilaDate(2), { isOpen: false })).status).toBe(400);
    expect(await db('special_days')).toHaveLength(0);
    await put(owner, manilaDate(2), { isOpen: false, reason: 'Fiesta' });
    await request(app).delete(`/api/v1/settings/special-days/${manilaDate(2)}`).set(owner);
    expect(await db('audit_logs').whereIn('action', ['settings.special_day_set', 'settings.special_day_remove']).pluck('action')).toHaveLength(2);
  });
});

describe('holiday import', () => {
  const year = Number(manilaDate(0).slice(0, 4)) + 1; // next year: nothing is in the past
  const imp = (headers, body) => request(app).post('/api/v1/settings/special-days/import-holidays').set(headers).send(body);

  it('adds the holidays, works out Holy Week, and keeps what the owner already set', async () => {
    const owner = await loginAs('owner');
    await put(owner, `${year}-12-25`, { isOpen: true, openTime: '10:00', closeTime: '14:00', reason: 'Half day Christmas' });
    const res = await imp(owner, { year });
    expect(res.status).toBe(201);
    const dates = res.body.data.added.map((h) => h.date);
    expect(dates).toContain(`${year}-01-01`);
    expect(dates).not.toContain(`${year}-12-25`);
    expect(res.body.data.skippedExisting).toBe(1);
    const goodFriday = res.body.data.added.find((h) => h.reason === 'Good Friday').date;
    expect(new Date(`${goodFriday}T00:00:00Z`).getUTCDay()).toBe(5);
    const heroes = res.body.data.added.find((h) => h.reason === 'National Heroes Day').date;
    expect(new Date(`${heroes}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(heroes.startsWith(`${year}-08-`)).toBe(true);
    expect(Number(heroes.slice(8))).toBeGreaterThan(24);
    const again = await imp(owner, { year });
    expect(again.body.data.added).toHaveLength(0);
    expect((await db('special_days').where({ day: `${year}-12-25` }).first()).is_open).toBeTruthy();
  });

  it('is owner only and checks the year', async () => {
    expect((await imp(await loginAs('staff'), { year })).status).toBe(403);
    expect((await imp(await loginAs('owner'), { year: year + 5 })).status).toBe(400);
  });
});
