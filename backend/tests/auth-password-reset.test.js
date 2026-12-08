import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword, verifyPassword } from '../src/utils/passwords.js';
import { MAX_CODE_ATTEMPTS } from '../src/modules/auth/auth.service.js';

const db = createDatabase();
const sent = [];
const app = createApp({ db, mailer: { async send(message) { sent.push(message); } } });
const OLD_PASSWORD = 'kape-at-tinapay';
const NEW_PASSWORD = 'bagong-kape-2026';
let oldHash;

async function createUser({ email = 'juan@example.com', verified = true, ...rest } = {}) {
  oldHash ??= await hashPassword(OLD_PASSWORD);
  const role = await db('roles').where({ code: 'customer' }).first('id');
  const [id] = await db('users').insert({
    role_id: role.id,
    full_name: 'Juan Dela Cruz',
    email,
    password_hash: oldHash,
    email_verified_at: verified ? new Date() : null,
    ...rest,
  });
  return id;
}

async function clean() {
  await db('audit_logs').del();
  await db('refresh_tokens').del();
  await db('verification_codes').del();
  await db('customer_profiles').del();
  await db('users').del();
}

const forgot = (email = 'juan@example.com') => request(app).post('/api/v1/auth/forgot-password').send({ email });
const reset = (overrides = {}) => request(app).post('/api/v1/auth/reset-password').send({
  email: 'juan@example.com', code: lastCode(), newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD, ...overrides,
});
const login = (password) => request(app).post('/api/v1/auth/login').send({ email: 'juan@example.com', password });
const lastCode = () => sent.at(-1)?.text.match(/code is (\d{6})/)[1] ?? '000000';
const wrongCode = () => String((Number(lastCode()) + 1) % 1_000_000).padStart(6, '0');

beforeEach(async () => {
  sent.length = 0;
  await clean();
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

describe('POST /api/v1/auth/forgot-password', () => {
  it('emails a reset code to an existing account', async () => {
    const id = await createUser();
    const res = await forgot('JUAN@example.com');

    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'juan@example.com', subject: expect.stringMatching(/reset/i) });

    const code = await db('verification_codes').where({ user_id: id, purpose: 'password_reset' }).first();
    expect(code.code_hash).not.toBe(lastCode());
  });

  it('gives the same answer for an unknown email and sends nothing', async () => {
    await createUser();
    const known = await forgot();
    sent.length = 0;
    const unknown = await forgot('nobody@example.com');

    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
    expect(sent).toHaveLength(0);
  });

  it('does not send a second code within the cooldown', async () => {
    await createUser();
    await forgot();
    await forgot();
    expect(sent).toHaveLength(1);
  });

  it('sends nothing for an anonymised account', async () => {
    await createUser({ status: 'anonymised' });
    expect((await forgot()).status).toBe(200);
    expect(sent).toHaveLength(0);
  });
});

describe('POST /api/v1/auth/reset-password', () => {
  it('changes the password, ends all sessions and writes an audit entry', async () => {
    const id = await createUser();
    const session = await login(OLD_PASSWORD);
    await forgot();

    const res = await reset();
    expect(res.status).toBe(200);

    expect(await verifyPassword((await db('users').where({ id }).first()).password_hash, NEW_PASSWORD)).toBe(true);
    expect((await login(OLD_PASSWORD)).status).toBe(401);
    expect((await login(NEW_PASSWORD)).status).toBe(200);

    const oldRefresh = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: session.body.data.refreshToken });
    expect(oldRefresh.status).toBe(401);

    const audit = await db('audit_logs').where({ action: 'auth.password_reset' }).first();
    expect(audit).toMatchObject({ actor_user_id: id, actor_role: 'customer', entity_id: String(id) });
  });

  it('works only once per code', async () => {
    await createUser();
    await forgot();
    const code = lastCode();
    expect((await reset({ code })).status).toBe(200);
    expect((await reset({ code })).body.error.code).toBe('CODE_EXPIRED');
  });

  it('verifies the email of an unverified account', async () => {
    const id = await createUser({ verified: false });
    await forgot();
    expect((await reset()).status).toBe(200);
    expect((await db('users').where({ id }).first()).email_verified_at).toBeInstanceOf(Date);
  });

  it('does not lift a restriction', async () => {
    await createUser({ status: 'restricted' });
    await forgot();
    expect((await reset()).status).toBe(200);
    expect((await login(NEW_PASSWORD)).body.error.code).toBe('ACCOUNT_RESTRICTED');
  });

  it('rejects a wrong code and counts the attempt', async () => {
    const id = await createUser();
    await forgot();

    const res = await reset({ code: wrongCode() });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
    expect((await db('verification_codes').where({ user_id: id }).first()).attempt_count).toBe(1);
    expect(await verifyPassword((await db('users').where({ id }).first()).password_hash, OLD_PASSWORD)).toBe(true);
  });

  it(`locks the code after ${MAX_CODE_ATTEMPTS} wrong tries`, async () => {
    await createUser();
    await forgot();
    for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) await reset({ code: wrongCode() });

    const res = await reset();
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('rejects an expired code', async () => {
    const id = await createUser();
    await forgot();
    await db('verification_codes').where({ user_id: id }).update({ expires_at: new Date(Date.now() - 1000) });
    expect((await reset()).body.error.code).toBe('CODE_EXPIRED');
  });

  it('does not accept an email verification code', async () => {
    const id = await createUser({ verified: false });
    await request(app).post('/api/v1/auth/resend-verification').send({ email: 'juan@example.com' });
    expect(sent).toHaveLength(1);
    expect((await reset()).body.error.code).toBe('CODE_EXPIRED');
    expect(await verifyPassword((await db('users').where({ id }).first()).password_hash, OLD_PASSWORD)).toBe(true);
  });

  it('answers an unknown email like a wrong code', async () => {
    const res = await reset({ email: 'nobody@example.com', code: '123456' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
  });

  it('validates the new password', async () => {
    const short = await reset({ code: '123456', newPassword: 'short', confirmPassword: 'short' });
    expect(short.status).toBe(400);
    const mismatch = await reset({ code: '123456', confirmPassword: 'something-else' });
    expect(mismatch.status).toBe(400);
    const sameAsEmail = await reset({ code: '123456', newPassword: 'juan@example.com', confirmPassword: 'juan@example.com' });
    expect(sameAsEmail.status).toBe(400);
  });
});
