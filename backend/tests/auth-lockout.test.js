import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';
import { assertNotLocked, MAX_FAILURES, LOCK_MS, recordFailure, WINDOW_MS } from '../src/modules/auth/loginThrottle.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';

async function clean() {
  await db('login_throttles').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(async () => {
  await clean();
  const role = await db('roles').where({ code: 'customer' }).first('id');
  const [id] = await db('users').insert({ role_id: role.id, full_name: 'Ana', email: 'ana@example.com', password_hash: await hashPassword(PASSWORD), email_verified_at: new Date() });
  await db('customer_profiles').insert({ user_id: id });
});
afterAll(async () => { await clean(); await db.destroy(); });

const login = (email, password) => request(app).post('/api/v1/auth/login').send({ email, password });
const fail = async (email, times) => { for (let i = 0; i < times; i += 1) await login(email, 'wrong-password-123'); };

describe('per-account login delay', () => {
  it('locks an email after 10 wrong passwords, even for the right password, and shows when to retry', async () => {
    await fail('ana@example.com', MAX_FAILURES - 1);
    expect((await login('ana@example.com', 'wrong-password-123')).status).toBe(401); // the 10th wrong try
    const locked = await login('ana@example.com', PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('LOGIN_TEMPORARILY_LOCKED');
    expect(locked.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    expect(locked.body.error.details.retryAfterSeconds).toBeLessThanOrEqual(LOCK_MS / 1000);
    expect((await login('other@example.com', 'x'.repeat(12))).status).toBe(401); // other accounts are unaffected
  });

  it('treats unknown emails the same, so lockouts do not reveal who is registered', async () => {
    await fail('nobody@example.com', MAX_FAILURES);
    expect((await login('nobody@example.com', 'wrong-password-123')).body.error.code).toBe('LOGIN_TEMPORARILY_LOCKED');
  });

  it('is cleared by a successful login and does not carry over', async () => {
    await fail('ana@example.com', MAX_FAILURES - 1);
    expect((await login('ana@example.com', PASSWORD)).status).toBe(200);
    expect(await db('login_throttles')).toHaveLength(0);
    await fail('ana@example.com', MAX_FAILURES - 1);
    expect((await login('ana@example.com', PASSWORD)).status).toBe(200);
  });

  it('counts simultaneous wrong guesses', async () => {
    await Promise.all(Array.from({ length: MAX_FAILURES }, () => login('ana@example.com', 'wrong-password-123')));
    expect((await login('ana@example.com', PASSWORD)).status).toBe(429);
  });

  it('ends the delay after the lock time and restarts the count after the window', async () => {
    const start = new Date('2026-12-14T10:00:00Z');
    for (let i = 0; i < MAX_FAILURES; i += 1) await recordFailure(db, 'a@example.com', new Date(start.getTime() + i * 1000));
    await expect(assertNotLocked(db, 'a@example.com', new Date(start.getTime() + 60_000))).rejects.toThrow(/Too many/);
    await expect(assertNotLocked(db, 'a@example.com', new Date(start.getTime() + LOCK_MS + 60_000))).resolves.toBeUndefined();
    // first wrong try after the lock starts a fresh count of 1
    await recordFailure(db, 'a@example.com', new Date(start.getTime() + LOCK_MS + 60_000));
    expect(await db('login_throttles').first('failed_count', 'locked_until')).toMatchObject({ failed_count: 1, locked_until: null });
    // slow guesses outside the window never add up
    await recordFailure(db, 'a@example.com', new Date(start.getTime() + LOCK_MS + 60_000 + WINDOW_MS + 1000));
    expect((await db('login_throttles').first('failed_count')).failed_count).toBe(1);
  });

  it('also protects cancel-deletion, which checks the password', async () => {
    await fail('ana@example.com', MAX_FAILURES);
    const res = await request(app).post('/api/v1/auth/cancel-deletion').send({ email: 'ana@example.com', password: PASSWORD });
    expect(res.status).toBe(429);
  });
});
