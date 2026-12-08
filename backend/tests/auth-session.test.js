import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { SignJWT } from 'jose';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';
import { authenticate, requirePermission, requireRole } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function createUser({ role = 'customer', email = 'juan@example.com', verified = true, ...rest } = {}) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id,
    full_name: 'Juan Dela Cruz',
    email,
    password_hash: passwordHash,
    email_verified_at: verified ? new Date() : null,
    ...rest,
  });
  return id;
}

const login = (email = 'juan@example.com', password = PASSWORD) => request(app).post('/api/v1/auth/login').send({ email, password });
const refresh = (refreshToken) => request(app).post('/api/v1/auth/refresh').send({ refreshToken });

beforeEach(async () => {
  await db('refresh_tokens').del();
  await db('verification_codes').del();
  await db('customer_profiles').del();
  await db('users').del();
});
afterAll(() => db.destroy());

describe('POST /api/v1/auth/login', () => {
  it('returns an access token, a refresh token and the user', async () => {
    const id = await createUser();
    const res = await login('JUAN@example.com');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      accessTokenExpiresInSeconds: 900,
      reactivated: false,
      user: { id, email: 'juan@example.com', role: 'customer', emailVerified: true },
    });
    expect(res.body.data.accessToken.split('.')).toHaveLength(3);
    expect(res.body.data.refreshToken.length).toBeGreaterThanOrEqual(40);

    const stored = await db('refresh_tokens').where({ user_id: id }).first();
    expect(stored.token_hash).not.toBe(res.body.data.refreshToken);
    expect((await db('users').where({ id }).first()).last_login_at).toBeInstanceOf(Date);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    await createUser();
    const wrongPassword = await login('juan@example.com', 'wrong-password');
    const unknownEmail = await login('nobody@example.com');

    for (const res of [wrongPassword, unknownEmail]) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    expect(await db('refresh_tokens').first()).toBeUndefined();
  });

  it('refuses an unverified email, but only after the password is right', async () => {
    await createUser({ verified: false });
    expect((await login('juan@example.com', 'wrong-password')).body.error.code).toBe('INVALID_CREDENTIALS');

    const res = await login();
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('reactivates an account the customer deactivated themselves', async () => {
    const id = await createUser({ status: 'deactivated', deactivated_by: 'customer' });
    const res = await login();

    expect(res.status).toBe(200);
    expect(res.body.data.reactivated).toBe(true);
    expect(await db('users').where({ id }).first('status', 'deactivated_by'))
      .toEqual({ status: 'active', deactivated_by: null });
  });

  it('keeps out accounts deactivated by the owner, restricted, or pending deletion', async () => {
    await createUser({ email: 'a@example.com', status: 'deactivated', deactivated_by: 'owner' });
    await createUser({ email: 'b@example.com', status: 'restricted' });
    await createUser({ email: 'c@example.com', status: 'deletion_requested' });

    expect((await login('a@example.com')).body.error.code).toBe('ACCOUNT_DEACTIVATED');
    expect((await login('b@example.com')).body.error.code).toBe('ACCOUNT_RESTRICTED');
    expect((await login('c@example.com')).body.error.code).toBe('ACCOUNT_DELETION_REQUESTED');
    expect(await db('refresh_tokens').first()).toBeUndefined();
    expect((await db('users').where({ email: 'a@example.com' }).first()).status).toBe('deactivated');
  });

  it('works the same for owner and staff accounts', async () => {
    await createUser({ role: 'owner', email: 'owner@example.com' });
    const res = await login('owner@example.com');
    expect(res.body.data.user.role).toBe('owner');
  });
});

describe('POST /api/v1/auth/refresh', () => {
  it('swaps a refresh token for a new pair, and the old one stops working', async () => {
    await createUser();
    const first = (await login()).body.data;

    const res = await refresh(first.refreshToken);
    expect(res.status).toBe(200);
    expect(res.body.data.refreshToken).not.toBe(first.refreshToken);
    expect(res.body.data.accessToken).toBeDefined();

    const old = await db('refresh_tokens').whereNotNull('replaced_by_id').first();
    expect(old.revoked_at).toBeInstanceOf(Date);
  });

  it('ends every session of the user when a used refresh token is presented again', async () => {
    await createUser();
    const phone = (await login()).body.data;
    const tablet = (await login()).body.data;
    const rotated = (await refresh(phone.refreshToken)).body.data;

    const reuse = await refresh(phone.refreshToken);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    expect((await refresh(rotated.refreshToken)).status).toBe(401);
    expect((await refresh(tablet.refreshToken)).status).toBe(401);
  });

  it('lets only one of two simultaneous refreshes of the same token succeed', async () => {
    await createUser();
    const { refreshToken } = (await login()).body.data;
    const results = await Promise.all([refresh(refreshToken), refresh(refreshToken)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it('rejects an expired or unknown refresh token', async () => {
    await createUser();
    const { refreshToken } = (await login()).body.data;
    await db('refresh_tokens').update({ expires_at: new Date(Date.now() - 1000) });

    expect((await refresh(refreshToken)).body.error.code).toBe('REFRESH_TOKEN_EXPIRED');
    expect((await refresh('x'.repeat(43))).body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('refuses to refresh once the owner deactivates the account', async () => {
    const id = await createUser();
    const { refreshToken } = (await login()).body.data;
    await db('users').where({ id }).update({ status: 'deactivated', deactivated_by: 'owner' });

    const res = await refresh(refreshToken);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DEACTIVATED');
    expect(await db('refresh_tokens').whereNull('revoked_at').first()).toBeUndefined();
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('revokes the refresh token and always answers 204', async () => {
    await createUser();
    const { refreshToken } = (await login()).body.data;

    expect((await request(app).post('/api/v1/auth/logout').send({ refreshToken })).status).toBe(204);
    expect((await refresh(refreshToken)).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/logout').send({ refreshToken })).status).toBe(204);
  });
});

describe('authorization middleware', () => {
  const guarded = express();
  guarded.get('/any', authenticate(db), (req, res) => res.json({ data: req.user }));
  guarded.get('/owner', authenticate(db), requireRole('owner'), (req, res) => res.json({ data: 'ok' }));
  guarded.get('/staff', authenticate(db), requireRole('staff', 'owner'), (req, res) => res.json({ data: 'ok' }));
  guarded.get('/catalog', authenticate(db), requirePermission(db, 'catalog.manage'), (req, res) => res.json({ data: 'ok' }));
  guarded.get('/cash', authenticate(db), requirePermission(db, 'payments.verify_cash'), (req, res) => res.json({ data: 'ok' }));
  guarded.use(errorHandler);

  async function tokenFor(role) {
    await createUser({ role, email: `${role}@example.com` });
    return (await login(`${role}@example.com`)).body.data.accessToken;
  }
  const get = (path, token) => request(guarded).get(path).set('Authorization', `Bearer ${token}`);

  it('requires a bearer token', async () => {
    const res = await request(guarded).get('/any');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects a tampered, forged or expired token', async () => {
    const token = await tokenFor('customer');
    const [header, payload, signature] = token.split('.');
    const elevated = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), role: 'owner' })).toString('base64url');
    expect((await get('/any', `${header}.${elevated}.${signature}`)).body.error.code).toBe('INVALID_TOKEN');

    const forged = await new SignJWT({ role: 'owner' }).setProtectedHeader({ alg: 'HS256' }).setSubject('1')
      .setIssuer('ctrl-brew-api').setExpirationTime('5m').sign(new TextEncoder().encode('a-different-secret-a-different-secret!!'));
    expect((await get('/any', forged)).body.error.code).toBe('INVALID_TOKEN');

    const expired = await new SignJWT({ role: 'customer' }).setProtectedHeader({ alg: 'HS256' }).setSubject('1')
      .setIssuer('ctrl-brew-api').setIssuedAt(Math.floor(Date.now() / 1000) - 3600).setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(process.env.JWT_ACCESS_SECRET));
    expect((await get('/any', expired)).body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('blocks a valid token as soon as the account is deactivated', async () => {
    const token = await tokenFor('customer');
    expect((await get('/any', token)).status).toBe(200);

    await db('users').where({ email: 'customer@example.com' }).update({ status: 'restricted' });
    const res = await get('/any', token);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ACCOUNT_NOT_ACTIVE');
  });

  it('enforces roles', async () => {
    const customer = await tokenFor('customer');
    const staff = await tokenFor('staff');
    const owner = await tokenFor('owner');

    expect((await get('/owner', customer)).status).toBe(403);
    expect((await get('/owner', staff)).status).toBe(403);
    expect((await get('/owner', owner)).status).toBe(200);
    expect((await get('/staff', customer)).status).toBe(403);
    expect((await get('/staff', staff)).status).toBe(200);
  });

  it('enforces permissions: staff can verify cash but cannot manage the catalog', async () => {
    const staff = await tokenFor('staff');
    const owner = await tokenFor('owner');
    const customer = await tokenFor('customer');

    expect((await get('/cash', staff)).status).toBe(200);
    expect((await get('/catalog', staff)).status).toBe(403);
    expect((await get('/catalog', owner)).status).toBe(200);
    expect((await get('/cash', customer)).status).toBe(403);
  });
});
