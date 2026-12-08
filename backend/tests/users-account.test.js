import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword, verifyPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
const NEW_PASSWORD = 'bagong-kape-2026';
let passwordHash;

async function createUser({ role = 'customer', email = 'juan@example.com', ...rest } = {}) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id,
    full_name: 'Juan Dela Cruz',
    email,
    mobile_number: role === 'customer' ? '+639171234567' : null,
    password_hash: passwordHash,
    email_verified_at: new Date(),
    ...rest,
  });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  return id;
}

async function loginSession(email = 'juan@example.com', password = PASSWORD) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return res.body.data;
}

const as = (session) => ({ Authorization: `Bearer ${session.accessToken}` });

async function clean() {
  await db('audit_logs').del();
  await db('refresh_tokens').del();
  await db('verification_codes').del();
  await db('customer_profiles').del();
  await db('users').del();
}

beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.destroy();
});

describe('authentication', () => {
  it('is required on every /users/me endpoint', async () => {
    for (const [method, path] of [
      ['get', '/me'], ['patch', '/me'], ['post', '/me/change-password'], ['post', '/me/deactivate'],
    ]) {
      const res = await request(app)[method](`/api/v1/users${path}`).send({});
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
  });
});

describe('GET /api/v1/users/me', () => {
  it('returns the customer account with the loyalty summary and no secrets', async () => {
    const id = await createUser();
    const res = await request(app).get('/api/v1/users/me').set(as(await loginSession()));

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      id,
      fullName: 'Juan Dela Cruz',
      email: 'juan@example.com',
      emailVerified: true,
      mobileNumber: '+639171234567',
      mobileVerified: false,
      role: 'customer',
      preferredLanguage: 'en',
      profilePhotoUrl: null,
      customer: { pointsBalance: 0, nearbyPromotionsOptIn: false, locationPermissionState: 'unknown' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);
  });

  it('has no customer section for staff', async () => {
    await createUser({ role: 'staff', email: 'staff@example.com' });
    const res = await request(app).get('/api/v1/users/me').set(as(await loginSession('staff@example.com')));
    expect(res.body.data.user.role).toBe('staff');
    expect(res.body.data.user.customer).toBeUndefined();
  });
});

describe('PATCH /api/v1/users/me', () => {
  it('updates the name and language and writes an audit entry', async () => {
    const id = await createUser();
    const res = await request(app).patch('/api/v1/users/me').set(as(await loginSession()))
      .send({ fullName: '  Juan P. Dela Cruz ', preferredLanguage: 'fil' });

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ fullName: 'Juan P. Dela Cruz', preferredLanguage: 'fil' });
    expect(await db('users').where({ id }).first('full_name')).toEqual({ full_name: 'Juan P. Dela Cruz' });

    const audit = await db('audit_logs').where({ action: 'user.profile_update' }).first();
    expect(audit).toMatchObject({ actor_user_id: id, actor_role: 'customer', entity_id: String(id) });
    expect(audit.metadata).toEqual({ fields: ['full_name', 'preferred_language'] });
  });

  it('rejects fields that have their own flow, and empty requests', async () => {
    await createUser();
    const session = await loginSession();
    for (const body of [{}, { email: 'other@example.com' }, { mobileNumber: '09170000000' }, { role: 'owner' }, { fullName: 'A' }]) {
      const res = await request(app).patch('/api/v1/users/me').set(as(session)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await db('users').first('email')).email).toBe('juan@example.com');
  });
});

describe('POST /api/v1/users/me/change-password', () => {
  const body = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD };

  it('changes the password, ends all sessions and writes an audit entry', async () => {
    const id = await createUser();
    const session = await loginSession();
    await loginSession(); // a second device

    const res = await request(app).post('/api/v1/users/me/change-password').set(as(session)).send(body);
    expect(res.status).toBe(200);

    expect(await verifyPassword((await db('users').where({ id }).first()).password_hash, NEW_PASSWORD)).toBe(true);
    expect(await db('refresh_tokens').where({ user_id: id }).whereNull('revoked_at')).toHaveLength(0);

    const refresh = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: session.refreshToken });
    expect(refresh.status).toBe(401);
    expect(await loginSession('juan@example.com', PASSWORD)).toBeUndefined();
    expect((await loginSession('juan@example.com', NEW_PASSWORD)).accessToken).toBeDefined();

    const audit = await db('audit_logs').where({ action: 'user.password_change' }).first();
    expect(audit).toMatchObject({ actor_user_id: id, entity_id: String(id) });
  });

  it('rejects a wrong current password and changes nothing', async () => {
    const id = await createUser();
    const session = await loginSession();
    const res = await request(app).post('/api/v1/users/me/change-password').set(as(session))
      .send({ ...body, currentPassword: 'not-my-password' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_PASSWORD');
    expect(await verifyPassword((await db('users').where({ id }).first()).password_hash, PASSWORD)).toBe(true);
    expect(await db('refresh_tokens').where({ user_id: id }).whereNull('revoked_at')).toHaveLength(1);
  });

  it('validates the new password', async () => {
    await createUser();
    const session = await loginSession();
    const send = (extra) => request(app).post('/api/v1/users/me/change-password').set(as(session)).send({ ...body, ...extra });

    expect((await send({ newPassword: 'short', confirmPassword: 'short' })).status).toBe(400);
    expect((await send({ confirmPassword: 'something-else' })).status).toBe(400);
    expect((await send({ newPassword: PASSWORD, confirmPassword: PASSWORD })).status).toBe(400);

    const sameAsEmail = await send({ newPassword: 'Juan@Example.com', confirmPassword: 'Juan@Example.com' });
    expect(sameAsEmail.status).toBe(400);
    expect(sameAsEmail.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /api/v1/users/me/deactivate', () => {
  it('deactivates a customer, ends sessions, and login reactivates', async () => {
    const id = await createUser();
    const session = await loginSession();

    const res = await request(app).post('/api/v1/users/me/deactivate').set(as(session)).send({ password: PASSWORD });
    expect(res.status).toBe(200);
    expect(await db('users').where({ id }).first('status', 'deactivated_by'))
      .toEqual({ status: 'deactivated', deactivated_by: 'customer' });
    expect(await db('audit_logs').where({ action: 'user.deactivate', entity_id: String(id) })).toHaveLength(1);

    // The old access token and refresh token stop working at once.
    expect((await request(app).get('/api/v1/users/me').set(as(session))).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: session.refreshToken })).status).toBe(401);

    const back = await request(app).post('/api/v1/auth/login').send({ email: 'juan@example.com', password: PASSWORD });
    expect(back.status).toBe(200);
    expect(back.body.data.reactivated).toBe(true);
    expect((await db('users').where({ id }).first('status')).status).toBe('active');
  });

  it('needs the correct password', async () => {
    const id = await createUser();
    const res = await request(app).post('/api/v1/users/me/deactivate').set(as(await loginSession())).send({ password: 'wrong-password' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_PASSWORD');
    expect((await db('users').where({ id }).first('status')).status).toBe('active');
  });

  it('is for customers only', async () => {
    for (const role of ['staff', 'owner']) {
      await clean();
      const id = await createUser({ role, email: `${role}@example.com` });
      const res = await request(app).post('/api/v1/users/me/deactivate')
        .set(as(await loginSession(`${role}@example.com`))).send({ password: PASSWORD });
      expect(res.status, role).toBe(403);
      expect((await db('users').where({ id }).first('status')).status).toBe('active');
    }
  });
});
