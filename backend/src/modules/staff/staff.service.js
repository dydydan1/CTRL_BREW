import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/passwords.js';
import { recordAudit } from '../audit/audit.service.js';
import { revokeAllRefreshTokens } from '../auth/auth.repository.js';

const like = (text) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;
const toStaff = (row) => ({
  id: row.id,
  fullName: row.full_name,
  email: row.email,
  status: row.status,
  createdAt: row.created_at.toISOString(),
  lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null,
});

// Owner tools for staff accounts. Every query is limited to the staff role, so owner and customer accounts cannot be touched here.
export function createStaffService({ db }) {
  const staffUsers = (conn = db) => conn('users as u').join('roles as r', 'r.id', 'u.role_id').where('r.code', 'staff').select('u.*');

  async function mustFind(conn, id, forUpdate = false) {
    const query = staffUsers(conn).where('u.id', id);
    const row = await (forUpdate ? query.forUpdate() : query).first();
    if (!row) throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff account not found.');
    return row;
  }

  async function changeStatus(actor, id, { from, to, action, reason }, client) {
    await db.transaction(async (trx) => {
      const current = await mustFind(trx, id, true);
      if (current.status !== from) throw new AppError(409, 'INVALID_ACCOUNT_STATE', `This account is ${current.status}, so it cannot be changed this way.`);
      await trx('users').where({ id }).update({ status: to, deactivated_by: to === 'active' ? null : 'owner' });
      if (to !== 'active') await revokeAllRefreshTokens(trx, id);
      await recordAudit(trx, { actor, action, entityType: 'user', entityId: id, metadata: { from, to, ...(reason ? { reason } : {}) }, ...client });
    });
    return toStaff(await mustFind(db, id));
  }

  return {
    async list({ search, status, limit, offset }) {
      const query = staffUsers();
      if (status) query.where('u.status', status);
      if (search) query.where((q) => q.whereRaw('u.full_name LIKE ?', [like(search)]).orWhereRaw('u.email LIKE ?', [like(search)]));
      const [{ n }] = await query.clone().clearSelect().count({ n: '*' });
      const rows = await query.orderBy('u.id', 'desc').limit(limit).offset(offset);
      return { items: rows.map(toStaff), total: Number(n) };
    },

    async get(id) { return toStaff(await mustFind(db, id)); },

    async create(actor, { fullName, email, password }, client) {
      const passwordHash = await hashPassword(password);
      return db.transaction(async (trx) => {
        if (await trx('users').where({ email }).first('id')) throw new AppError(409, 'EMAIL_TAKEN', 'That email is already used by another account.');
        const role = await trx('roles').where({ code: 'staff' }).first('id');
        const [id] = await trx('users').insert({
          role_id: role.id, full_name: fullName, email, password_hash: passwordHash, email_verified_at: new Date(),
        });
        await recordAudit(trx, { actor, action: 'staff.create', entityType: 'user', entityId: id, metadata: { email }, ...client });
        return toStaff(await mustFind(trx, id));
      });
    },

    deactivate(actor, id, { reason }, client) {
      return changeStatus(actor, id, { from: 'active', to: 'deactivated', action: 'staff.deactivate', reason }, client);
    },
    reactivate(actor, id, { reason }, client) {
      return changeStatus(actor, id, { from: 'deactivated', to: 'active', action: 'staff.reactivate', reason }, client);
    },

    async resetPassword(actor, id, { newPassword }, client) {
      const passwordHash = await hashPassword(newPassword);
      await db.transaction(async (trx) => {
        await mustFind(trx, id, true);
        await trx('users').where({ id }).update({ password_hash: passwordHash });
        await revokeAllRefreshTokens(trx, id);
        await recordAudit(trx, { actor, action: 'staff.password_reset', entityType: 'user', entityId: id, metadata: {}, ...client });
      });
      return { id, passwordReset: true };
    },
  };
}
