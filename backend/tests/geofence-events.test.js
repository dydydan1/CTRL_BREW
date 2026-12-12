import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { createGeofenceService } from '../src/modules/geofence/geofence.service.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const geofence = createGeofenceService({ db });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role, { optIn = true, permission = 'background', email = `${role}@example.com` } = {}) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date(),
  });
  if (role === 'customer') {
    await db('customer_profiles').insert({ user_id: id, nearby_promotions_opt_in: optIn, location_permission_state: permission });
  }
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, role, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}

const SHOP = { latitude: 14.5995, longitude: 120.9842 };
const at = (metersNorth) => ({ latitude: SHOP.latitude + metersNorth * 0.000009, longitude: SHOP.longitude });

async function clean() {
  await db('geofence_notifications').del();
  await db('orders').del();
  await db('promotions').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
  await db('business_settings').where({ id: 1 }).update({ latitude: null, longitude: null, geofence_radius_meters: 200 });
  await db('operating_hours').update({ is_open: true, open_time: '08:00:00', close_time: '20:00:00' });
}
beforeEach(async () => {
  await clean();
  await db('business_settings').where({ id: 1 }).update({ latitude: SHOP.latitude, longitude: SHOP.longitude });
  await db('operating_hours').update({ is_open: true, open_time: '00:00:00', close_time: '00:00:00' });
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

const hours = (n) => new Date(Date.now() + n * 3600_000);
const promo = (extra = {}) => db('promotions').insert({
  title: 'Nearby deal', offer_type: 'percentage', percent_off: 10, redemption_method: 'automatic', visibility: 'nearby',
  starts_at: hours(-1), ends_at: hours(24), ...extra,
}).then(([id]) => id);
const send = (customer, point = at(50), event = 'enter') => request(app).post('/api/v1/geofence/events').set(customer.headers).send({ event, ...point });

describe('POST /geofence/events', () => {
  it('queues one notification when everything checks out', async () => {
    const customer = await loginAs('customer');
    const id = await promo();
    const res = await send(customer);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ eligible: true, reason: 'QUEUED', promotion: { id, title: 'Nearby deal' } });
    const row = await db('geofence_notifications').first();
    expect(row).toMatchObject({ user_id: customer.id, promotion_id: id, status: 'pending' });
    // The row holds no position at all.
    expect(Object.keys(row).sort()).toEqual(['created_at', 'id', 'local_date', 'promotion_id', 'status', 'user_id']);
  });

  it('needs a customer login and a valid enter report', async () => {
    expect((await request(app).post('/api/v1/geofence/events').send({ event: 'enter', ...SHOP })).status).toBe(401);
    expect((await send(await loginAs('staff'))).status).toBe(403);
    const customer = await loginAs('customer');
    expect((await send(customer, at(10), 'exit')).status).toBe(400);
    expect((await send(customer, { latitude: 99999, longitude: 0 })).status).toBe(400);
    expect((await send(customer, { ...at(10), accuracy: 3 })).status).toBe(400);
  });

  it('says why it is not eligible, without using up the daily slot', async () => {
    await promo();
    const quiet = await loginAs('customer', { optIn: false, email: 'a@example.com' });
    expect((await send(quiet)).body.data).toEqual({ eligible: false, reason: 'NOT_OPTED_IN' });
    const denied = await loginAs('customer', { permission: 'denied', email: 'b@example.com' });
    expect((await send(denied)).body.data.reason).toBe('LOCATION_PERMISSION_OFF');
    const unknown = await loginAs('customer', { permission: 'unknown', email: 'c@example.com' });
    expect((await send(unknown)).body.data.reason).toBe('LOCATION_PERMISSION_OFF');

    const customer = await loginAs('customer', { email: 'd@example.com' });
    expect((await send(customer, at(400))).body.data.reason).toBe('OUTSIDE_GEOFENCE');
    await db('business_settings').where({ id: 1 }).update({ latitude: null, longitude: null });
    expect((await send(customer)).body.data.reason).toBe('SHOP_LOCATION_NOT_SET');
    expect(await db('geofence_notifications')).toHaveLength(0);
  });

  it('stays quiet when the shop is closed or there is no campaign', async () => {
    const customer = await loginAs('customer');
    expect((await send(customer)).body.data.reason).toBe('NO_PROMOTION');
    await promo({ audience: 'loyal', loyal_min_orders: 9 });
    await promo({ is_active: false, title: 'Paused' });
    await promo({ visibility: 'general', title: 'Everywhere' });
    expect((await send(customer)).body.data.reason).toBe('NO_PROMOTION');
    await promo({ title: 'Real' });
    await db('operating_hours').update({ is_open: false, open_time: null, close_time: null });
    expect((await send(customer)).body.data.reason).toBe('SHOP_CLOSED');
    expect(await db('geofence_notifications')).toHaveLength(0);
  });

  it('allows only one per customer per Philippine day', async () => {
    const customer = await loginAs('customer');
    const id = await promo({ starts_at: new Date('2026-12-01T00:00:00Z'), ends_at: new Date('2026-12-31T00:00:00Z') });
    const point = at(30);
    // 23:59 on 12 Dec in Manila is 15:59 UTC.
    expect((await geofence.processEvent(customer, point, new Date('2026-12-12T15:59:00Z'))).eligible).toBe(true);
    expect((await geofence.processEvent(customer, point, new Date('2026-12-12T10:00:00Z'))).reason).toBe('ALREADY_NOTIFIED_TODAY');
    // 00:01 on 13 Dec in Manila is a new business day.
    const next = await geofence.processEvent(customer, point, new Date('2026-12-12T16:01:00Z'));
    expect(next).toMatchObject({ eligible: true, promotion: { id } });
    const days = (await db('geofence_notifications').orderBy('local_date')).map((r) => String(r.local_date.toISOString?.() ?? r.local_date).slice(0, 10));
    expect(days).toHaveLength(2);
  });

  it('gives only one notification when two reports arrive together', async () => {
    const customer = await loginAs('customer');
    await promo();
    const results = await Promise.all([send(customer), send(customer), send(customer)]);
    expect(results.filter((r) => r.body.data.eligible)).toHaveLength(1);
    expect(await db('geofence_notifications')).toHaveLength(1);
  });

  it('offers the campaign that ends soonest', async () => {
    const customer = await loginAs('customer');
    await promo({ title: 'Later', ends_at: hours(48) });
    const soon = await promo({ title: 'Soon', ends_at: hours(2) });
    expect((await send(customer)).body.data.promotion.id).toBe(soon);
  });
});
