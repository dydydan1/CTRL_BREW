import { AppError } from '../../utils/AppError.js';
import { hashPassword, verifyPassword } from '../../utils/passwords.js';
import { recordAudit } from '../audit/audit.service.js';
import { revokeAllRefreshTokens } from '../auth/auth.repository.js';
import {
  EMAIL_CODE_TTL_MINUTES, consumeCode, issueCodeUnlessRecent, throwIfWrongCode,
} from '../auth/verificationCodes.js';
import * as repo from './users.repository.js';

function toAccount(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    emailVerified: row.email_verified_at != null,
    mobileNumber: row.mobile_number,
    mobileVerified: row.mobile_verified_at != null,
    role: row.role,
    preferredLanguage: row.preferred_language,
    profilePhotoUrl: row.profile_photo_url,
    createdAt: row.created_at.toISOString(),
    ...(row.role === 'customer' ? {
      customer: {
        pointsBalance: Number(row.points_balance ?? 0),
        nearbyPromotionsOptIn: Boolean(row.nearby_promotions_opt_in),
        locationPermissionState: row.location_permission_state,
      },
    } : {}),
  };
}

const wrongPassword = () => new AppError(400, 'INVALID_PASSWORD', 'The password is incorrect.');

export function createUsersService({ db, mailer }) {
  return {
    async getMe(userId) {
      return toAccount(await repo.findAccount(db, userId));
    },

    async updateMe(actor, { fullName, preferredLanguage }, client) {
      const fields = {
        ...(fullName !== undefined ? { full_name: fullName } : {}),
        ...(preferredLanguage !== undefined ? { preferred_language: preferredLanguage } : {}),
      };
      await db.transaction(async (trx) => {
        await repo.updateUser(trx, actor.id, fields);
        await recordAudit(trx, {
          actor, action: 'user.profile_update', entityType: 'user', entityId: actor.id,
          metadata: { fields: Object.keys(fields) }, ...client,
        });
      });
      return toAccount(await repo.findAccount(db, actor.id));
    },

    // Ends every session, so the user logs in again with the new password.
    // Access tokens already issued stay valid until they expire (at most 15 minutes).
    async changePassword(actor, { currentPassword, newPassword }, client) {
      const current = await repo.findPasswordHash(db, actor.id);
      if (!(await verifyPassword(current.password_hash, currentPassword))) throw wrongPassword();
      if (newPassword.toLowerCase() === current.email.toLowerCase()) {
        throw new AppError(400, 'VALIDATION_ERROR', 'The request is invalid.', [
          { location: 'body', path: 'newPassword', message: 'Password must not be your email address.' },
        ]);
      }

      const passwordHash = await hashPassword(newPassword);
      await db.transaction(async (trx) => {
        await repo.updateUser(trx, actor.id, { password_hash: passwordHash });
        await revokeAllRefreshTokens(trx, actor.id);
        await recordAudit(trx, {
          actor, action: 'user.password_change', entityType: 'user', entityId: actor.id, ...client,
        });
      });
    },

    // Customers only. Logging in again reactivates the account (approved rule).
    async deactivate(actor, { password }, client) {
      const current = await repo.findPasswordHash(db, actor.id);
      if (!(await verifyPassword(current.password_hash, password))) throw wrongPassword();

      await db.transaction(async (trx) => {
        await repo.updateUser(trx, actor.id, { status: 'deactivated', deactivated_by: 'customer' });
        await revokeAllRefreshTokens(trx, actor.id);
        await recordAudit(trx, {
          actor, action: 'user.deactivate', entityType: 'user', entityId: actor.id, ...client,
        });
      });
    },

    // Step 1 of an email change: a code goes to the NEW address. Nothing changes until it is confirmed.
    async requestEmailChange(actor, { newEmail, password }) {
      const current = await repo.findPasswordHash(db, actor.id);
      if (!(await verifyPassword(current.password_hash, password))) throw wrongPassword();
      if (newEmail === current.email.toLowerCase()) {
        throw new AppError(400, 'VALIDATION_ERROR', 'The request is invalid.', [
          { location: 'body', path: 'newEmail', message: 'This is already your email address.' },
        ]);
      }
      if (await repo.findUserIdByEmail(db, newEmail)) {
        throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
      }

      const sent = await db.transaction((trx) => issueCodeUnlessRecent(trx, mailer, {
        userId: actor.id,
        purpose: 'email_change',
        to: newEmail,
        newValue: newEmail,
        message: (code) => ({
          subject: 'Confirm your new Top G Fog and Brew email',
          text: `Your confirmation code is ${code}. It expires in ${EMAIL_CODE_TTL_MINUTES} minutes.\n\nIf you did not ask to change your email, you can ignore this message.`,
        }),
      }));
      if (!sent) throw new AppError(429, 'CODE_RECENTLY_SENT', 'A code was just sent. Wait a minute before asking for another.');
    },

    // Step 2: the code proves the user owns the new address. Ends every session, so the user logs in
    // with the new email, and tells the old address about the change.
    async confirmEmailChange(actor, { code }, client) {
      await db.transaction(async (trx) => {
        const check = await consumeCode(trx, actor.id, 'email_change', code);
        if (check.wrongCode) return check;

        const { email: oldEmail } = await repo.findPasswordHash(trx, actor.id);
        try {
          await repo.updateUser(trx, actor.id, { email: check.newValue, email_verified_at: new Date() });
        } catch (error) {
          // Someone else registered this email after the code was sent.
          if (error.code === 'ER_DUP_ENTRY') throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
          throw error;
        }
        await revokeAllRefreshTokens(trx, actor.id);
        await recordAudit(trx, {
          actor, action: 'user.email_change', entityType: 'user', entityId: actor.id,
          metadata: { from: oldEmail, to: check.newValue }, ...client,
        });
        await mailer.send({
          to: oldEmail,
          subject: 'Your Top G Fog and Brew email was changed',
          text: `The email on your account was changed to ${check.newValue}. If this was not you, contact the shop right away.`,
        });
        return null;
      }).then(throwIfWrongCode);
    },

    // Customers only. The account is blocked at once (status deletion_requested); the owner decides later.
    async requestDeletion(actor, { password, reason }, client) {
      const current = await repo.findPasswordHash(db, actor.id);
      if (!(await verifyPassword(current.password_hash, password))) throw wrongPassword();

      const request = await db.transaction(async (trx) => {
        if (!(await repo.markDeletionRequested(trx, actor.id))) {
          throw new AppError(409, 'DELETION_ALREADY_REQUESTED', 'A deletion request already exists for this account.');
        }
        const row = await repo.insertDeletionRequest(trx, { user_id: actor.id, reason: reason || null });
        await revokeAllRefreshTokens(trx, actor.id);
        await recordAudit(trx, {
          actor, action: 'user.deletion_request', entityType: 'user', entityId: actor.id, ...client,
        });
        return row;
      });
      return { id: request.id, status: request.status, requestedAt: request.requested_at.toISOString() };
    },
  };
}
