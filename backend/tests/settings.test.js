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
  await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${role}`, email: `${role}@example.com`,
    password_hash: passwordHash, email_verified_at: new Date(),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}

const week = (override = {}) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday, isOpen: true, openTime: '09:00', closeTime: '18:00', ...(override[weekday] ?? {}),
}));

async function reset() {
  await db('audit_logs').del();
  await db('refresh_tokens').del();
  await db('users').del();
  await db('business_settings').where({ id: 1 }).update({
    business_name: 'Top G Fog and Brew', timezone: 'Asia/Manila', min_lead_minutes: 30, max_days_ahead: 7,
  });
  await db('operating_hours').update({ is_open: true, open_time: '08:00:00', close_time: '20:00:00' });
}

beforeEach(reset);
afterAll(async () => {
  await reset();
  await db.destroy();
});

describe('reading settings', () => {
  it('shows hours publicly with the default settings', async () => {
    const res = await request(app).get('/api/v1/business');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ businessName: 'Top G Fog and Brew', timezone: 'Asia/Manila', minLeadMinutes: 30, maxDaysAhead: 7 });
    expect(res.body.data.hours).toHaveLength(7);
    expect(typeof res.body.data.isOpenNow).toBe('boolean');
    expect(res.body.data.hours[0]).toEqual({ weekday: 0, isOpen: true, openTime: '08:00', closeTime: '20:00' });
  });

  it('lets owner and staff read, but not customers or anonymous callers', async () => {
    expect((await request(app).get('/api/v1/settings')).status).toBe(401);
    expect((await request(app).get('/api/v1/settings').set(await loginAs('customer'))).status).toBe(403);
    expect((await request(app).get('/api/v1/settings').set(await loginAs('staff'))).status).toBe(200);
    expect((await request(app).get('/api/v1/settings').set(await loginAs('owner'))).status).toBe(200);
  });
});

describe('changing settings', () => {
  it('lets only the owner change them, and audits it', async () => {
    const staff = await loginAs('staff');
    const owner = await loginAs('owner');
    expect((await request(app).patch('/api/v1/settings').set(staff).send({ maxDaysAhead: 3 })).status).toBe(403);
    expect((await request(app).put('/api/v1/settings/hours').set(staff).send({ days: week() })).status).toBe(403);

    const res = await request(app).patch('/api/v1/settings').set(owner).send({ businessName: 'Top G', minLeadMinutes: 45 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ businessName: 'Top G', minLeadMinutes: 45, maxDaysAhead: 7 });
    expect(await db('audit_logs').where({ action: 'settings.update' })).toHaveLength(1);
  });

  it('rejects empty, unknown and invalid fields', async () => {
    const owner = await loginAs('owner');
    const patch = (body) => request(app).patch('/api/v1/settings').set(owner).send(body);
    expect((await patch({})).status).toBe(400);
    expect((await patch({ timezone: 'Mars/Base' })).status).toBe(400);
    expect((await patch({ minLeadMinutes: -1 })).status).toBe(400);
    expect((await patch({ colour: 'red' })).status).toBe(400);
  });
});

describe('changing operating hours', () => {
  it('replaces the whole week, including closed days', async () => {
    const owner = await loginAs('owner');
    const days = week({ 0: { isOpen: false, openTime: null, closeTime: null } });
    const res = await request(app).put('/api/v1/settings/hours').set(owner).send({ days });
    expect(res.status).toBe(200);
    expect(res.body.data.hours[0]).toEqual({ weekday: 0, isOpen: false, openTime: null, closeTime: null });
    expect(res.body.data.hours[1]).toEqual({ weekday: 1, isOpen: true, openTime: '09:00', closeTime: '18:00' });
    expect(await db('audit_logs').where({ action: 'settings.hours_update' })).toHaveLength(1);
  });

  it('accepts a closing time after midnight', async () => {
    const owner = await loginAs('owner');
    const days = week({ 5: { openTime: '14:00', closeTime: '02:00' } });
    const res = await request(app).put('/api/v1/settings/hours').set(owner).send({ days });
    expect(res.status).toBe(200);
    expect(res.body.data.hours[5]).toEqual({ weekday: 5, isOpen: true, openTime: '14:00', closeTime: '02:00' });
  });

  it('rejects a bad week and stores nothing', async () => {
    const owner = await loginAs('owner');
    const put = (days) => request(app).put('/api/v1/settings/hours').set(owner).send({ days });
    expect((await put(week().slice(1))).status).toBe(400);
    expect((await put(week({ 3: { weekday: 2 } }))).status).toBe(400);
    expect((await put(week({ 1: { openTime: '09:00', closeTime: '09:00' } }))).status).toBe(400);
    expect((await put(week({ 1: { openTime: '9am' } }))).status).toBe(400);
    expect((await put(week({ 1: { openTime: null } }))).status).toBe(400);
    const res = await request(app).get('/api/v1/business');
    expect(res.body.data.hours[1].openTime).toBe('08:00');
  });
});

describe('changing the business timezone', () => {
  it('is owner only, validated, and shows up in the public business info', async () => {
    const owner = await loginAs('owner');
    const staff = await loginAs('staff');
    expect((await request(app).patch('/api/v1/settings').set(staff).send({ timezone: 'Asia/Tokyo' })).status).toBe(403);
    expect((await request(app).patch('/api/v1/settings').set(owner).send({ timezone: 'Not/AZone' })).status).toBe(400);

    const nearlyAllDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, isOpen: true, openTime: '00:00', closeTime: '23:59' }));
    await request(app).put('/api/v1/settings/hours').set(owner).send({ days: nearlyAllDay });
    expect((await request(app).patch('/api/v1/settings').set(owner).send({ timezone: 'Asia/Tokyo' })).body.data.timezone).toBe('Asia/Tokyo');
    expect((await request(app).get('/api/v1/business')).body.data.timezone).toBe('Asia/Tokyo');
    expect(await db('audit_logs').where({ action: 'settings.update' })).toHaveLength(1);
  });
});
