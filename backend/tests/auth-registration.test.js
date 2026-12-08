import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { verifyPassword } from '../src/utils/passwords.js';
import { MAX_CODE_ATTEMPTS } from '../src/modules/auth/auth.service.js';

const db = createDatabase();
const sent = [];
const mailer = { async send(message) { sent.push(message); } };
const app = createApp({ db, mailer });

const validBody = {
  fullName: 'Juan Dela Cruz',
  email: 'Juan@Example.com',
  mobileNumber: '0917 123 4567',
  password: 'kape-at-tinapay',
  confirmPassword: 'kape-at-tinapay',
};

const register = (overrides = {}) => request(app).post('/api/v1/auth/register').send({ ...validBody, ...overrides });
const lastCode = () => sent.at(-1).text.match(/code is (\d{6})/)[1];

beforeEach(async () => {
  sent.length = 0;
  await db('verification_codes').del();
  await db('customer_profiles').del();
  await db('users').del();
});
afterAll(() => db.destroy());

describe('POST /api/v1/auth/register', () => {
  it('creates an unverified customer with a profile and emails a code', async () => {
    const res = await register();

    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({
      fullName: 'Juan Dela Cruz',
      email: 'juan@example.com',
      mobileNumber: '+639171234567',
      emailVerified: false,
    });

    const user = await db('users as u').join('roles as r', 'r.id', 'u.role_id')
      .where('u.email', 'juan@example.com').first('u.*', 'r.code as role');
    expect(user.role).toBe('customer');
    expect(user.status).toBe('active');
    expect(user.email_verified_at).toBeNull();
    expect(await db('customer_profiles').where({ user_id: user.id }).first()).toBeDefined();

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('juan@example.com');
    expect(lastCode()).toMatch(/^\d{6}$/);
  });

  it('stores an Argon2id hash, never the password or the code', async () => {
    await register();
    const user = await db('users').where({ email: 'juan@example.com' }).first();
    expect(user.password_hash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(user.password_hash, validBody.password)).toBe(true);

    const code = await db('verification_codes').where({ user_id: user.id }).first();
    expect(code.code_hash).toHaveLength(64);
    expect(code.code_hash).not.toContain(lastCode());
  });

  it('accepts the common Philippine mobile formats', async () => {
    for (const [i, mobile] of ['09171234567', '+639171234568', '639171234569', '917-123-4560'].entries()) {
      const res = await register({ email: `user${i}@example.com`, mobileNumber: mobile });
      expect(res.status, mobile).toBe(201);
    }
    expect((await db('users').pluck('mobile_number')).sort())
      .toEqual(['+639171234560', '+639171234567', '+639171234568', '+639171234569']);
  });

  it('rejects a duplicate email in any letter case', async () => {
    await register();
    const res = await register({ email: 'JUAN@example.COM', mobileNumber: '09170000000' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects a duplicate mobile number written differently', async () => {
    await register();
    const res = await register({ email: 'other@example.com', mobileNumber: '+63 917 123 4567' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('MOBILE_TAKEN');
  });

  it('creates only one account when the same sign-up is sent twice at once', async () => {
    const results = await Promise.all([register(), register()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await db('users').count({ n: '*' }).first()).toMatchObject({ n: 1 });
  });

  it('validates every field and reports them together', async () => {
    const res = await register({
      fullName: ' ', email: 'not-an-email', mobileNumber: '12345', password: 'short', confirmPassword: 'other',
    });
    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d) => d.path).sort();
    expect(paths).toEqual(expect.arrayContaining(['fullName', 'email', 'mobileNumber', 'password']));
    expect(await db('users').first()).toBeUndefined();
  });

  it('rejects mismatched password confirmation', async () => {
    const res = await register({ confirmPassword: 'something-else' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'confirmPassword' })]);
  });

  it('ignores fields a client should not set, such as role or status', async () => {
    await register({ role: 'owner', status: 'restricted', emailVerified: true });
    const user = await db('users as u').join('roles as r', 'r.id', 'u.role_id').first('u.status', 'u.email_verified_at', 'r.code');
    expect(user).toMatchObject({ code: 'customer', status: 'active', email_verified_at: null });
  });
});

describe('POST /api/v1/auth/verify-email', () => {
  const verify = (code, email = 'juan@example.com') => request(app).post('/api/v1/auth/verify-email').send({ email, code });

  it('verifies the email with the right code, once', async () => {
    await register();
    const code = lastCode();

    const res = await verify(code);
    expect(res.status).toBe(200);
    expect(res.body.data.user.emailVerified).toBe(true);

    const user = await db('users').where({ email: 'juan@example.com' }).first();
    expect(user.email_verified_at).toBeInstanceOf(Date);

    // Verifying again is harmless.
    expect((await verify(code)).status).toBe(200);
  });

  it('rejects a wrong code and counts the attempt', async () => {
    await register();
    const wrong = lastCode() === '000000' ? '111111' : '000000';

    const res = await verify(wrong);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
    expect((await db('verification_codes').first()).attempt_count).toBe(1);
  });

  it(`locks the code after ${MAX_CODE_ATTEMPTS} wrong attempts, even if the right code follows`, async () => {
    await register();
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) await verify(wrong);

    const res = await verify(code);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('rejects an expired code', async () => {
    await register();
    await db('verification_codes').update({ expires_at: new Date(Date.now() - 1000) });

    const res = await verify(lastCode());
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CODE_EXPIRED');
  });

  it('gives the same answer for an unknown email as for a wrong code', async () => {
    const res = await verify('123456', 'nobody@example.com');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
  });
});

describe('POST /api/v1/auth/resend-verification', () => {
  const resend = (email = 'juan@example.com') => request(app).post('/api/v1/auth/resend-verification').send({ email });

  it('sends a new code after the cooldown and the old code stops working', async () => {
    await register();
    const oldCode = lastCode();
    await db('verification_codes').update({ created_at: new Date(Date.now() - 61_000) });

    const res = await resend();
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(2);
    const newCode = lastCode();

    if (oldCode !== newCode) {
      expect((await request(app).post('/api/v1/auth/verify-email').send({ email: 'juan@example.com', code: oldCode })).status).toBe(400);
    }
    expect((await request(app).post('/api/v1/auth/verify-email').send({ email: 'juan@example.com', code: newCode })).status).toBe(200);
  });

  it('does not send another code within the 60-second cooldown', async () => {
    await register();
    expect((await resend()).status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it('answers the same for unknown emails and sends nothing', async () => {
    const res = await resend('nobody@example.com');
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(0);
  });
});
