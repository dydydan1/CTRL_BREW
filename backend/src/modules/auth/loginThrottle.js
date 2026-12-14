import { createHash } from 'node:crypto';
import { AppError } from '../../utils/AppError.js';

// After MAX_FAILURES wrong passwords within WINDOW_MS for one email, that email waits LOCK_MS before another try.
// The per-IP limit still applies on top. Trade-off: someone can delay a known email by failing on purpose for LOCK_MS.
export const MAX_FAILURES = 10;
export const WINDOW_MS = 15 * 60_000;
export const LOCK_MS = 15 * 60_000;

const hashOf = (email) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

export async function assertNotLocked(db, email, now = new Date()) {
  const row = await db('login_throttles').where({ email_hash: hashOf(email) }).first('locked_until');
  if (row?.locked_until && row.locked_until > now) {
    const seconds = Math.ceil((row.locked_until - now) / 1000);
    throw new AppError(429, 'LOGIN_TEMPORARILY_LOCKED', `Too many wrong passwords. Try again in ${Math.ceil(seconds / 60)} minute(s), or reset your password.`, { retryAfterSeconds: seconds });
  }
}

// One atomic statement (assignments run left to right, so the window is changed last), so two simultaneous wrong guesses are both counted.
export async function recordFailure(db, email, now = new Date()) {
  const hash = hashOf(email);
  const windowEnd = new Date(now.getTime() - WINDOW_MS);
  const lockUntil = new Date(now.getTime() + LOCK_MS);
  await db.raw(
    `INSERT INTO login_throttles (email_hash, failed_count, window_started_at) VALUES (?, 1, ?)
     ON DUPLICATE KEY UPDATE
       failed_count = IF(window_started_at < ? OR locked_until IS NOT NULL AND locked_until <= ?, 1, failed_count + 1),
       locked_until = IF(window_started_at < ? OR locked_until IS NOT NULL AND locked_until <= ?, NULL, locked_until),
       window_started_at = IF(window_started_at < ? OR locked_until IS NOT NULL AND locked_until <= ?, VALUES(window_started_at), window_started_at)`,
    [hash, now, windowEnd, now, windowEnd, now, windowEnd, now],
  );
  // The statement above counts; this one starts the wait once the count reaches the limit.
  await db('login_throttles').where({ email_hash: hash }).where('failed_count', '>=', MAX_FAILURES).whereNull('locked_until').update({ locked_until: lockUntil });
}

export async function clearFailures(db, email) {
  await db('login_throttles').where({ email_hash: hashOf(email) }).del();
}
