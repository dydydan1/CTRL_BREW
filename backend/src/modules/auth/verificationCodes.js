import { AppError } from '../../utils/AppError.js';
import { codeMatchesHash, generateNumericCode, hashCode } from '../../utils/codes.js';
import * as repo from './auth.repository.js';

export const EMAIL_CODE_TTL_MINUTES = 30;
export const MAX_CODE_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SECONDS = 60;

export const invalidCode = () => new AppError(400, 'INVALID_CODE', 'The code is incorrect.');

// Replaces any open code of this purpose with a new one and emails it to `to`.
// `message(code)` returns { subject, text }. `newValue` is the pending email, applied only after confirmation.
export async function issueCode(trx, mailer, { userId, purpose, to, newValue = null, message }) {
  const code = generateNumericCode();
  await repo.closeOpenCodes(trx, userId, purpose);
  await repo.insertCode(trx, {
    user_id: userId,
    purpose,
    code_hash: hashCode(code),
    new_value: newValue,
    expires_at: new Date(Date.now() + EMAIL_CODE_TTL_MINUTES * 60_000),
  });
  await mailer.send({ to, ...message(code) });
}

// Like issueCode, but sends nothing if a code was sent less than RESEND_COOLDOWN_SECONDS ago.
// Returns whether a code was sent.
export async function issueCodeUnlessRecent(trx, mailer, args) {
  const latest = await repo.latestOpenCode(trx, args.userId, args.purpose, { forUpdate: true });
  if (latest && Date.now() - latest.created_at.getTime() < RESEND_COOLDOWN_SECONDS * 1000) return false;
  await issueCode(trx, mailer, args);
  return true;
}

// Checks a code inside a transaction and marks it used on success: { ok: true, newValue }.
// A wrong code returns { wrongCode: true } instead of throwing, so the caller can let the
// transaction commit (keeping the attempt count) and throw afterwards with throwIfWrongCode.
export async function consumeCode(trx, userId, purpose, code) {
  const stored = await repo.latestOpenCode(trx, userId, purpose, { forUpdate: true });
  if (!stored || stored.expires_at <= new Date()) {
    throw new AppError(400, 'CODE_EXPIRED', 'The code has expired. Request a new one.');
  }
  if (stored.attempt_count >= MAX_CODE_ATTEMPTS) {
    throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong codes. Request a new one.');
  }
  if (!codeMatchesHash(code, stored.code_hash)) {
    await trx('verification_codes').where({ id: stored.id }).increment('attempt_count', 1);
    return { wrongCode: true };
  }
  await trx('verification_codes').where({ id: stored.id }).update({ consumed_at: new Date() });
  return { ok: true, newValue: stored.new_value };
}

export function throwIfWrongCode(result) {
  if (result?.wrongCode) throw invalidCode();
  return result;
}
