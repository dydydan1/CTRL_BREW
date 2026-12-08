import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';
import { MAX_CODE_ATTEMPTS } from '../src/modules/auth/auth.service.js';

const db = createDatabase();
const sent = [];
const app = createApp({ db, mailer: { async send(message) { sent.push(message); } } });
const PASSWORD = 'kape-at-tinapay';
const NEW_EMAIL = 'juan.new@example.com';
let passwordHash;

async function createUser({ role = 'customer', email = 'juan@example.com', ...rest } = {}) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({
    role_id: roleRow.id,
    full_name: 'Juan Dela Cruz',
    email,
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
const requestChange = (session, body = {}) => request(app).post('/api/v1/users/me/change-email')
  .set(as(session)).send({ newEmail: NEW_EMAIL, password: PASSWORD, ...body });
const confirmChange = (session, code = lastCode()) => request(app).post('/api/v1/users/me/change-email/confirm')
  .set(as(session)).send({ code });
const lastCode = () => sent.at(-1)?.text.match(/code is (\d{6})/)[1] ?? '000000';
const wrongCode = () => String((Number(lastCode()) + 1) % 1_000_000).padStart(6, '0');

async function clean() {
  await db('audit_logs').del();
  await db('account_deletion_requests').del();
  await db('refresh_tokens').del();
  await db('verification_codes').del();
  await db('customer_profiles').del();
  await db('users').del();
}

beforeEach(async () => {
  sent.length = 0;
  await clean();
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

describe('authentication', () => {
  it('is required on the new endpoints', async () => {
    for (const path of ['/me/change-email', '/me/change-email/confirm', '/me/deletion-request']) {
      const res = await request(app).post(`/api/v1/users${path}`).send({});
      expect(res.status, path).toBe(401);
    }
  });
});

describe('POST /api/v1/users/me/change-email', () => {
  it('emails a code to the new address and changes nothing yet', async () => {
    const id = await createUser();
    const res = await requestChange(await loginSession());

    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(NEW_EMAIL);
    const code = await db('verification_codes').where({ user_id: id, purpose: 'email_change' }).first();
    expect(code.new_value).toBe(NEW_EMAIL);
    expect(code.code_hash).not.toBe(lastCode());
    expect((await db('users').where({ id }).first('email')).email).toBe('juan@example.com');
  });

  it('needs the correct password', async () => {
    await createUser();
    const res = await requestChange(await loginSession(), { password: 'wrong-password' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_PASSWORD');
    expect(sent).toHaveLength(0);
  });

  it('rejects the current email and an email another account uses', async () => {
    await createUser();
    await createUser({ role: 'staff', email: 'taken@example.com' });
    const session = await loginSession();

    expect((await requestChange(session, { newEmail: 'JUAN@example.com' })).body.error.code).toBe('VALIDATION_ERROR');
    const taken = await requestChange(session, { newEmail: 'taken@example.com' });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('EMAIL_TAKEN');
    expect(sent).toHaveLength(0);
  });

  it('refuses a second code within the cooldown', async () => {
    await createUser();
    const session = await loginSession();
    await requestChange(session);
    const again = await requestChange(session);
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe('CODE_RECENTLY_SENT');
    expect(sent).toHaveLength(1);
  });
});

describe('POST /api/v1/users/me/change-email/confirm', () => {
  it('changes the email, ends sessions, tells the old address and writes an audit entry', async () => {
    const id = await createUser();
    const session = await loginSession();
    await requestChange(session);

    const res = await confirmChange(session);
    expect(res.status).toBe(200);

    const user = await db('users').where({ id }).first();
    expect(user.email).toBe(NEW_EMAIL);
    expect(user.email_verified_at).toBeInstanceOf(Date);
    expect(await db('refresh_tokens').where({ user_id: id }).whereNull('revoked_at')).toHaveLength(0);

    expect(sent.at(-1)).toMatchObject({ to: 'juan@example.com', text: expect.stringContaining(NEW_EMAIL) });
    expect(await loginSession('juan@example.com')).toBeUndefined();
    expect((await loginSession(NEW_EMAIL)).accessToken).toBeDefined();

    const audit = await db('audit_logs').where({ action: 'user.email_change' }).first();
    expect(audit).toMatchObject({ actor_user_id: id, entity_id: String(id) });
    expect(audit.metadata).toEqual({ from: 'juan@example.com', to: NEW_EMAIL });
  });

  it('works only once per code', async () => {
    await createUser();
    const session = await loginSession();
    await requestChange(session);
    const code = lastCode();
    expect((await confirmChange(session, code)).status).toBe(200);

    const second = await loginSession(NEW_EMAIL);
    expect((await confirmChange(second, code)).body.error.code).toBe('CODE_EXPIRED');
  });

  it('counts wrong codes and locks after the limit', async () => {
    const id = await createUser();
    const session = await loginSession();
    await requestChange(session);

    const first = await confirmChange(session, wrongCode());
    expect(first.status).toBe(400);
    expect(first.body.error.code).toBe('INVALID_CODE');
    expect((await db('verification_codes').where({ user_id: id }).first()).attempt_count).toBe(1);

    for (let i = 1; i < MAX_CODE_ATTEMPTS; i += 1) await confirmChange(session, wrongCode());
    const locked = await confirmChange(session);
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('TOO_MANY_ATTEMPTS');
    expect((await db('users').where({ id }).first('email')).email).toBe('juan@example.com');
  });

  it('rejects an expired code and a code of another purpose', async () => {
    const id = await createUser();
    const session = await loginSession();
    await requestChange(session);
    await db('verification_codes').where({ user_id: id }).update({ expires_at: new Date(Date.now() - 1000) });
    expect((await confirmChange(session)).body.error.code).toBe('CODE_EXPIRED');

    await request(app).post('/api/v1/auth/forgot-password').send({ email: 'juan@example.com' });
    expect((await confirmChange(session)).body.error.code).toBe('CODE_EXPIRED');
  });

  it('fails if someone else took the email in the meantime, and keeps the old email', async () => {
    const id = await createUser();
    const session = await loginSession();
    await requestChange(session);
    await createUser({ role: 'staff', email: NEW_EMAIL });

    const res = await confirmChange(session);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
    expect((await db('users').where({ id }).first('email')).email).toBe('juan@example.com');
  });
});

describe('POST /api/v1/users/me/deletion-request', () => {
  it('blocks the account, records the request, ends sessions and writes an audit entry', async () => {
    const id = await createUser();
    const session = await loginSession();

    const res = await request(app).post('/api/v1/users/me/deletion-request').set(as(session))
      .send({ password: PASSWORD, reason: '  Moving abroad  ' });
    expect(res.status).toBe(201);
    expect(res.body.data.request).toMatchObject({ status: 'pending' });
    expect(new Date(res.body.data.request.requestedAt).getTime()).not.toBeNaN();

    expect((await db('users').where({ id }).first('status')).status).toBe('deletion_requested');
    expect(await db('account_deletion_requests').where({ user_id: id }))
      .toMatchObject([{ status: 'pending', reason: 'Moving abroad' }]);
    expect(await db('refresh_tokens').where({ user_id: id }).whereNull('revoked_at')).toHaveLength(0);
    expect(await db('audit_logs').where({ action: 'user.deletion_request', entity_id: String(id) })).toHaveLength(1);

    expect((await request(app).get('/api/v1/users/me').set(as(session))).status).toBe(401);
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'juan@example.com', password: PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_DELETION_REQUESTED');
  });

  it('needs the correct password and changes nothing without it', async () => {
    const id = await createUser();
    const res = await request(app).post('/api/v1/users/me/deletion-request')
      .set(as(await loginSession())).send({ password: 'wrong-password' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_PASSWORD');
    expect((await db('users').where({ id }).first('status')).status).toBe('active');
    expect(await db('account_deletion_requests')).toHaveLength(0);
  });

  it('is for customers only', async () => {
    for (const role of ['staff', 'owner']) {
      await clean();
      const id = await createUser({ role, email: `${role}@example.com` });
      const res = await request(app).post('/api/v1/users/me/deletion-request')
        .set(as(await loginSession(`${role}@example.com`))).send({ password: PASSWORD });
      expect(res.status, role).toBe(403);
      expect((await db('users').where({ id }).first('status')).status).toBe('active');
    }
  });
});

describe('POST /api/v1/auth/cancel-deletion', () => {
  const cancel = (body = {}) => request(app).post('/api/v1/auth/cancel-deletion')
    .send({ email: 'juan@example.com', password: PASSWORD, ...body });
  const askDeletion = async () => request(app).post('/api/v1/users/me/deletion-request')
    .set(as(await loginSession())).send({ password: PASSWORD });

  it('restores the account, cancels the request, writes an audit entry and allows login', async () => {
    const id = await createUser();
    await askDeletion();

    const res = await cancel();
    expect(res.status).toBe(200);
    expect((await db('users').where({ id }).first('status')).status).toBe('active');
    expect(await db('account_deletion_requests').where({ user_id: id })).toMatchObject([{ status: 'cancelled' }]);
    expect(await db('audit_logs').where({ action: 'user.deletion_cancel', entity_id: String(id) })).toHaveLength(1);
    expect((await loginSession()).accessToken).toBeDefined();
  });

  it('does not log the user in', async () => {
    await createUser();
    await askDeletion();
    expect((await cancel()).body.data.accessToken).toBeUndefined();
  });

  it('allows a new request after cancelling', async () => {
    const id = await createUser();
    await askDeletion();
    await cancel();
    expect((await askDeletion()).status).toBe(201);
    expect(await db('account_deletion_requests').where({ user_id: id }).orderBy('id'))
      .toMatchObject([{ status: 'cancelled' }, { status: 'pending' }]);
  });

  it('gives the same error for a wrong password and an unknown email, and changes nothing', async () => {
    const id = await createUser();
    await askDeletion();

    const wrong = await cancel({ password: 'wrong-password' });
    const unknown = await cancel({ email: 'nobody@example.com' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS', message: wrong.body.error.message });
    expect((await db('users').where({ id }).first('status')).status).toBe('deletion_requested');
  });

  it('refuses when there is no pending request', async () => {
    await createUser();
    const res = await cancel();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NO_PENDING_DELETION');
  });

  it('does not touch a restricted account that has no pending request', async () => {
    const id = await createUser({ status: 'restricted' });
    expect((await cancel()).body.error.code).toBe('NO_PENDING_DELETION');
    expect((await db('users').where({ id }).first('status')).status).toBe('restricted');
  });
});
