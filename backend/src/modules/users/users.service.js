import { AppError } from '../../utils/AppError.js';
import { hashPassword, verifyPassword } from '../../utils/passwords.js';
import { recordAudit } from '../audit/audit.service.js';
import { revokeAllRefreshTokens } from '../auth/auth.repository.js';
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
        pointsBalance: row.points_balance,
        nearbyPromotionsOptIn: Boolean(row.nearby_promotions_opt_in),
        locationPermissionState: row.location_permission_state,
      },
    } : {}),
  };
}

const wrongPassword = () => new AppError(400, 'INVALID_PASSWORD', 'The password is incorrect.');

export function createUsersService({ db }) {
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
  };
}
