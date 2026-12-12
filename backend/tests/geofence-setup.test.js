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
    role_id: roleRow.id, full_name: `Test ${role}`, email: `${role}@example.com`, password_hash: passwordHash, email_verified_at: new Date(),
  });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}

async function clean() {
  await db('audit_logs').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
  await db('business_settings').where({ id: 1 }).update({ latitude: null, longitude: null, geofence_radius_meters: 200 });
}
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.destroy();
});

const put = (headers, body) => request(app).put('/api/v1/settings/location').set(headers).send(body);

describe('shop location', () => {
  it('is empty at first, set by the owner only, and public to the app', async () => {
    expect((await request(app).get('/api/v1/business')).body.data.location).toBeNull();
    expect((await put({}, { latitude: 14.5, longitude: 121 })).status).toBe(401);
    expect((await put((await loginAs('staff')).headers, { latitude: 14.5, longitude: 121 })).status).toBe(403);

    const owner = await loginAs('owner');
    const res = await put(owner.headers, { latitude: 14.5995, longitude: 120.9842 });
    expect(res.status).toBe(200);
    expect(res.body.data.location).toEqual({ latitude: 14.5995, longitude: 120.9842, radiusMeters: 200 });
    expect((await request(app).get('/api/v1/business')).body.data.location.radiusMeters).toBe(200);
    expect(await db('audit_logs').where({ action: 'settings.location_update' })).toHaveLength(1);
  });

  it('keeps the radius unless a new one is sent, and validates', async () => {
    const owner = await loginAs('owner');
    await put(owner.headers, { latitude: 14.5, longitude: 121, radiusMeters: 300 });
    expect((await put(owner.headers, { latitude: 14.6, longitude: 121 })).body.data.location.radiusMeters).toBe(300);
    expect((await put(owner.headers, { latitude: 91, longitude: 121 })).status).toBe(400);
    expect((await put(owner.headers, { latitude: 14, longitude: 181 })).status).toBe(400);
    expect((await put(owner.headers, { latitude: 14, longitude: 121, radiusMeters: 10 })).status).toBe(400);
    expect((await put(owner.headers, { latitude: 14, longitude: 121, extra: 1 })).status).toBe(400);
  });
});

describe('customer privacy choices', () => {
  const patch = (headers, body) => request(app).patch('/api/v1/users/me/privacy').set(headers).send(body);

  it('starts with nothing agreed, and customers only', async () => {
    const customer = await loginAs('customer');
    const res = await request(app).get('/api/v1/users/me/privacy').set(customer.headers);
    expect(res.body.data).toEqual({ nearbyPromotionsOptIn: false, nearbyPromotionsOptInAt: null, locationPermissionState: 'unknown' });
    expect((await request(app).get('/api/v1/users/me/privacy').set((await loginAs('staff')).headers)).status).toBe(403);
    expect((await request(app).get('/api/v1/users/me/privacy')).status).toBe(401);
  });

  it('keeps consent and location permission as separate choices, and audits them', async () => {
    const customer = await loginAs('customer');
    const one = await patch(customer.headers, { locationPermissionState: 'background' });
    expect(one.body.data).toMatchObject({ nearbyPromotionsOptIn: false, locationPermissionState: 'background' });
    const two = await patch(customer.headers, { nearbyPromotionsOptIn: true });
    expect(two.body.data).toMatchObject({ nearbyPromotionsOptIn: true, locationPermissionState: 'background' });
    expect(two.body.data.nearbyPromotionsOptInAt).not.toBeNull();
    const off = await patch(customer.headers, { nearbyPromotionsOptIn: false });
    expect(off.body.data).toMatchObject({ nearbyPromotionsOptIn: false, nearbyPromotionsOptInAt: null });
    expect(await db('audit_logs').where({ action: 'user.privacy_update' })).toHaveLength(3);
  });

  it('rejects bad values and empty requests', async () => {
    const customer = await loginAs('customer');
    expect((await patch(customer.headers, {})).status).toBe(400);
    expect((await patch(customer.headers, { locationPermissionState: 'always' })).status).toBe(400);
    expect((await patch(customer.headers, { nearbyPromotionsOptIn: 'yes' })).status).toBe(400);
    expect((await patch((await loginAs('staff')).headers, { nearbyPromotionsOptIn: true })).status).toBe(403);
  });
});
