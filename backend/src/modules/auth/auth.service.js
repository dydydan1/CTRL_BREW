import { AppError } from '../../utils/AppError.js';
import { hashPassword, verifyPassword } from '../../utils/passwords.js';
import { env } from '../../config/env.js';
import { generateRefreshToken, hashRefreshToken, signAccessToken } from '../../utils/tokens.js';
import { codeMatchesHash, generateNumericCode, hashCode } from '../../utils/codes.js';
import * as repo from './auth.repository.js';

export const EMAIL_CODE_TTL_MINUTES = 30;
export const MAX_CODE_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SECONDS = 60;

const PURPOSE = 'email_verification';

function toPublicUser(user) {
  return {
    id: user.id,
    fullName: user.full_name,
    email: user.email,
    mobileNumber: user.mobile_number,
    emailVerified: user.email_verified_at != null,
    ...(user.role ? { role: user.role } : {}),
  };
}

// Used when the email is unknown, so a failed login takes as long as a wrong password.
let dummyHashPromise;
const dummyHash = () => (dummyHashPromise ??= hashPassword('not-a-real-password'));

// Why a user may not hold a session. null means they may.
function sessionBlocker(user) {
  if (!user.email_verified_at) return new AppError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email before logging in.');
  if (user.status === 'restricted') return new AppError(403, 'ACCOUNT_RESTRICTED', 'This account is restricted. Please contact the shop.');
  if (user.status === 'deletion_requested') {
    return new AppError(403, 'ACCOUNT_DELETION_REQUESTED', 'This account is scheduled for deletion. Please contact the shop.');
  }
  if (user.status === 'deactivated') return new AppError(403, 'ACCOUNT_DEACTIVATED', 'This account is deactivated. Please contact the shop.');
  if (user.status !== 'active') return new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
  return null;
}

async function issueSession(trx, user, { userAgent, ipAddress }) {
  const refreshToken = generateRefreshToken();
  const refreshTokenExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  const refreshTokenId = await repo.insertRefreshToken(trx, {
    user_id: user.id,
    token_hash: hashRefreshToken(refreshToken),
    expires_at: refreshTokenExpiresAt,
    user_agent: userAgent?.slice(0, 255) ?? null,
    ip_address: ipAddress ?? null,
  });

  return {
    refreshTokenId,
    session: {
      accessToken: await signAccessToken(user),
      accessTokenExpiresInSeconds: env.ACCESS_TOKEN_TTL_MINUTES * 60,
      refreshToken,
      refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
    },
  };
}

async function issueEmailCode(trx, mailer, user) {
  const code = generateNumericCode();
  await repo.closeOpenCodes(trx, user.id, PURPOSE);
  await repo.insertCode(trx, {
    user_id: user.id,
    purpose: PURPOSE,
    code_hash: hashCode(code),
    expires_at: new Date(Date.now() + EMAIL_CODE_TTL_MINUTES * 60_000),
  });

  await mailer.send({
    to: user.email,
    subject: 'Your Top G Fog and Brew verification code',
    text: `Hi ${user.full_name},\n\nYour verification code is ${code}. It expires in ${EMAIL_CODE_TTL_MINUTES} minutes.\n\nIf you did not create an account, you can ignore this email.`,
  });
}

export function createAuthService({ db, mailer }) {
  return {
    async register({ fullName, email, mobileNumber, password }) {
      const existing = await repo.findUserIdsByEmailOrMobile(db, { email, mobileNumber });
      if (existing.some((u) => u.email.toLowerCase() === email)) {
        throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
      }
      if (existing.some((u) => u.mobile_number === mobileNumber)) {
        throw new AppError(409, 'MOBILE_TAKEN', 'An account with this mobile number already exists.');
      }

      const passwordHash = await hashPassword(password);

      try {
        return await db.transaction(async (trx) => {
          const user = {
            role_id: await repo.roleIdByCode(trx, 'customer'),
            full_name: fullName,
            email,
            mobile_number: mobileNumber,
            password_hash: passwordHash,
          };
          user.id = await repo.insertUser(trx, user);
          await repo.insertCustomerProfile(trx, user.id);
          await issueEmailCode(trx, mailer, user);
          return toPublicUser(user);
        });
      } catch (error) {
        // Two sign-ups racing for the same email or number: the unique key decides.
        if (error.code === 'ER_DUP_ENTRY') {
          const field = /mobile_number/.test(error.message) ? 'MOBILE_TAKEN' : 'EMAIL_TAKEN';
          throw new AppError(409, field, 'An account with these details already exists.');
        }
        throw error;
      }
    },

    async verifyEmail({ email, code }) {
      return db.transaction(async (trx) => {
        const user = await repo.findUserByEmail(trx, email);
        if (!user) throw new AppError(400, 'INVALID_CODE', 'The code is incorrect.');
        if (user.email_verified_at) return toPublicUser(user);

        const stored = await repo.latestOpenCode(trx, user.id, PURPOSE, { forUpdate: true });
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

        const now = new Date();
        await trx('verification_codes').where({ id: stored.id }).update({ consumed_at: now });
        await trx('users').where({ id: user.id }).update({ email_verified_at: now });
        return toPublicUser({ ...user, email_verified_at: now });
      }).then((result) => {
        // Thrown outside the transaction so the attempt counter increment is kept.
        if (result.wrongCode) throw new AppError(400, 'INVALID_CODE', 'The code is incorrect.');
        return result;
      });
    },

    async login({ email, password }, client) {
      const user = await repo.findUserWithRoleByEmail(db, email);
      const passwordOk = user
        ? await verifyPassword(user.password_hash, password)
        : (await verifyPassword(await dummyHash(), password), false);

      if (!user || !passwordOk || user.status === 'anonymised') {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
      }

      // Approved rule: logging in reactivates an account the customer deactivated themselves.
      const reactivate = user.status === 'deactivated' && user.deactivated_by === 'customer';
      const blocker = sessionBlocker(reactivate ? { ...user, status: 'active' } : user);
      if (blocker) throw blocker;

      return db.transaction(async (trx) => {
        const now = new Date();
        await trx('users').where({ id: user.id }).update({
          last_login_at: now,
          ...(reactivate ? { status: 'active', deactivated_by: null } : {}),
        });
        const { session } = await issueSession(trx, user, client);
        return { ...session, reactivated: reactivate, user: toPublicUser(user) };
      });
    },

    // Swaps a refresh token for a new pair. Each refresh token works once; presenting a used one
    // means it was copied, so every session of that user is ended.
    async refresh({ refreshToken }, client) {
      const result = await db.transaction(async (trx) => {
        const stored = await repo.findRefreshTokenForUpdate(trx, hashRefreshToken(refreshToken));
        if (!stored) return { error: new AppError(401, 'INVALID_REFRESH_TOKEN', 'Please log in again.') };

        if (stored.revoked_at) {
          await repo.revokeAllRefreshTokens(trx, stored.user_id);
          return { error: new AppError(401, 'REFRESH_TOKEN_REUSED', 'Please log in again.') };
        }
        if (stored.expires_at <= new Date()) {
          return { error: new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Please log in again.') };
        }

        const user = await repo.findUserWithRoleById(trx, stored.user_id);
        const blocker = sessionBlocker(user);
        if (blocker) {
          await repo.revokeAllRefreshTokens(trx, user.id);
          return { error: blocker };
        }

        const { session, refreshTokenId } = await issueSession(trx, user, client);
        await trx('refresh_tokens').where({ id: stored.id })
          .update({ revoked_at: new Date(), replaced_by_id: refreshTokenId });
        return { session: { ...session, user: toPublicUser(user) } };
      });

      // Errors are thrown after the transaction commits, so revocations are kept.
      if (result.error) throw result.error;
      return result.session;
    },

    async logout({ refreshToken }) {
      await db('refresh_tokens')
        .where({ token_hash: hashRefreshToken(refreshToken) })
        .whereNull('revoked_at')
        .update({ revoked_at: new Date() });
    },

    // Always succeeds from the caller's view, so it cannot be used to discover registered emails.
    async resendVerification({ email }) {
      await db.transaction(async (trx) => {
        const user = await repo.findUserByEmail(trx, email);
        if (!user || user.email_verified_at) return;

        const latest = await repo.latestOpenCode(trx, user.id, PURPOSE, { forUpdate: true });
        if (latest && Date.now() - latest.created_at.getTime() < RESEND_COOLDOWN_SECONDS * 1000) return;

        await issueEmailCode(trx, mailer, user);
      });
    },
  };
}
