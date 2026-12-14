import { randomBytes } from 'node:crypto';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/passwords.js';
import { recordAudit } from '../audit/audit.service.js';

const ACTIVE_ORDER = ['pending', 'confirmed', 'preparing', 'ready_for_pickup'];
const OPEN_REFUND = ['pending_refund', 'processing'];

const toItem = (row) => ({
  id: row.id,
  status: row.status,
  reason: row.reason,
  requestedAt: row.requested_at.toISOString(),
  processedAt: row.processed_at ? row.processed_at.toISOString() : null,
  notes: row.notes,
  customer: { id: row.user_id, fullName: row.full_name, email: row.email, status: row.user_status },
});

// Owner handling of customer deletion requests. Approving anonymises the account and keeps order, payment and points records
// (shop and tax records) with no personal details left on them.
export function createDeletionService({ db, mailer }) {
  const base = (conn = db) => conn('account_deletion_requests as d').join('users as u', 'u.id', 'd.user_id')
    .select('d.*', 'u.full_name', 'u.email', 'u.status as user_status');

  async function mustFind(conn, id, forUpdate = false) {
    const query = base(conn).where('d.id', id);
    const row = await (forUpdate ? query.forUpdate() : query).first();
    if (!row) throw new AppError(404, 'DELETION_REQUEST_NOT_FOUND', 'Deletion request not found.');
    return row;
  }
  const mustBePending = (row) => {
    if (row.status !== 'pending' || row.user_status !== 'deletion_requested') {
      throw new AppError(409, 'DELETION_NOT_PENDING', 'This request is no longer pending.');
    }
  };

  return {
    async list({ status, limit, offset }) {
      const query = base();
      if (status) query.where('d.status', status);
      const [{ n }] = await query.clone().clearSelect().count({ n: '*' });
      const rows = await query.orderBy('d.requested_at', 'asc').orderBy('d.id', 'asc').limit(limit).offset(offset);
      return { items: rows.map(toItem), total: Number(n) };
    },

    async get(id) {
      return toItem(await mustFind(db, id));
    },

    async reject(actor, id, { notes }, client) {
      await db.transaction(async (trx) => {
        const row = await mustFind(trx, id, true);
        mustBePending(row);
        await trx('account_deletion_requests').where({ id }).update({
          status: 'rejected', processed_by: actor.id, processed_at: trx.fn.now(3), notes: notes ?? null,
        });
        await trx('users').where({ id: row.user_id, status: 'deletion_requested' }).update({ status: 'active' });
        await recordAudit(trx, {
          actor, action: 'customer.deletion_reject', entityType: 'user', entityId: row.user_id, metadata: { requestId: id }, ...client,
        });
      });
      return this.get(id);
    },

    async approve(actor, id, { notes }, client) {
      // Slow hash made before the transaction so no row lock is held while it runs. Nobody knows this password.
      const lockedHash = await hashPassword(randomBytes(32).toString('hex'));
      let oldEmail;
      let userId;
      await db.transaction(async (trx) => {
        const row = await mustFind(trx, id, true);
        mustBePending(row);
        userId = row.user_id;
        oldEmail = row.email;

        const busyOrders = await trx('orders').where({ user_id: userId }).whereIn('status', ACTIVE_ORDER).count({ n: '*' }).first();
        const busyRefunds = await trx('refunds as r').join('orders as o', 'o.id', 'r.order_id')
          .where('o.user_id', userId).whereIn('r.status', OPEN_REFUND).count({ n: '*' }).first();
        if (Number(busyOrders.n) > 0 || Number(busyRefunds.n) > 0) {
          throw new AppError(409, 'DELETION_BLOCKED', 'This customer still has an order in progress or a refund being processed. Finish those first.');
        }

        await trx('users').where({ id: userId }).update({
          full_name: 'Deleted customer',
          email: `deleted-${userId}@deleted.invalid`,
          email_verified_at: null,
          mobile_number: null,
          mobile_verified_at: null,
          profile_photo_url: null,
          password_hash: lockedHash,
          status: 'anonymised',
          deactivated_by: null,
        });
        await trx('orders').where({ user_id: userId }).update({ customer_name: 'Deleted customer' });
        await trx('customer_profiles').where({ user_id: userId }).update({
          nearby_promotions_opt_in: false, nearby_promotions_opt_in_at: null, location_permission_state: 'unknown',
        });
        await trx('push_tokens').where({ user_id: userId }).del();
        await trx('push_devices').where({ user_id: userId }).del();
        await trx('notifications').where({ user_id: userId }).del();
        await trx('notification_preferences').where({ user_id: userId }).del();
        await trx('geofence_notifications').where({ user_id: userId }).del();
        await trx('verification_codes').where({ user_id: userId }).del();
        await trx('refresh_tokens').where({ user_id: userId }).del();
        await trx('account_deletion_requests').where({ id }).update({
          status: 'completed', processed_by: actor.id, processed_at: trx.fn.now(3), notes: notes ?? null,
        });
        await recordAudit(trx, {
          actor, action: 'customer.anonymise', entityType: 'user', entityId: userId, metadata: { requestId: id }, ...client,
        });
      });
      // Best effort: the account is already anonymised, so a mail failure must not undo it.
      try {
        await mailer.send({
          to: oldEmail,
          subject: 'Your Top G Fog and Brew account was deleted',
          text: 'As you asked, your personal details were removed from your account. Order records are kept without your name or contact details.',
        });
      } catch { /* shortcut: mail failure is ignored, add a retry queue if the shop needs proof of delivery */ }
      return this.get(id);
    },
  };
}
