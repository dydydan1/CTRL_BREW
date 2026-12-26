import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { pointsAdjusted } from '../notifications/events.js';
import { balanceColumn, balanceOf } from '../loyalty/points.service.js';
import { revokeAllRefreshTokens } from '../auth/auth.repository.js';
import { view as orderView } from '../orders/orders.view.js';

const like = (text) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

const toListItem = (row) => ({
  id: row.id,
  fullName: row.full_name,
  email: row.email,
  mobileNumber: row.mobile_number,
  status: row.status,
  deactivatedBy: row.deactivated_by,
  pointsBalance: Number(row.points_balance ?? 0),
  createdAt: row.created_at.toISOString(),
  lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null,
});

// Owner tools for customer accounts. Every query is limited to the customer role, so staff and owner accounts are never exposed here.
export function createCustomersService({ db }) {
  const customers = (conn = db) => conn('users as u').join('roles as r', 'r.id', 'u.role_id').leftJoin('customer_profiles as cp', 'cp.user_id', 'u.id')
    .where('r.code', 'customer')
    // QR-code guests have no account to manage.
    .whereNotExists((q) => q.from('guest_profiles as gp').whereRaw('gp.user_id = u.id'));

  async function mustFind(conn, id, { forUpdate = false } = {}) {
    const query = customers(conn).where('u.id', id).select('u.*', balanceColumn(conn), 'cp.nearby_promotions_opt_in', 'cp.location_permission_state');
    const row = await (forUpdate ? query.forUpdate() : query).first();
    if (!row) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    return row;
  }

  // Moves the account only from the states given; the WHERE decides if two owners act at once.
  async function changeStatus(actor, id, { from, to, deactivatedBy = null, action, reason }, client) {
    await db.transaction(async (trx) => {
      const current = await mustFind(trx, id, { forUpdate: true });
      if (!from.includes(current.status)) {
        throw new AppError(409, 'INVALID_ACCOUNT_STATE', `This account is ${current.status}, so it cannot be changed this way.`);
      }
      await trx('users').where({ id }).update({ status: to, deactivated_by: deactivatedBy });
      if (to !== 'active') await revokeAllRefreshTokens(trx, id);
      await recordAudit(trx, {
        actor, action, entityType: 'user', entityId: id, metadata: { from: current.status, to, ...(reason ? { reason } : {}) }, ...client,
      });
    });
    return this.get(id);
  }

  return {
    async list({ search, status, limit, offset }) {
      const query = customers().select('u.*', balanceColumn(db));
      if (status) query.where('u.status', status);
      if (search) {
        query.where((q) => q.whereRaw('u.full_name LIKE ?', [like(search)]).orWhereRaw('u.email LIKE ?', [like(search)])
          .orWhereRaw('u.mobile_number LIKE ?', [like(search)]));
      }
      const [{ n }] = await query.clone().clearSelect().count({ n: '*' });
      const rows = await query.orderBy('u.id', 'desc').limit(limit).offset(offset);
      return { items: rows.map(toListItem), total: Number(n) };
    },

    async get(id) {
      const row = await mustFind(db, id);
      const [orders] = await db('orders').where({ user_id: id }).select(
        db.raw('COUNT(*) AS orders_count'),
        db.raw("SUM(status = 'completed') AS completed_count"),
        db.raw("COALESCE(SUM(CASE WHEN status = 'completed' THEN total_centavos END), 0) AS completed_total"),
      );
      const [{ earned }] = await db('points_transactions').where({ user_id: id, type: 'earn' }).sum({ earned: 'points' });
      const pending = await db('account_deletion_requests').where({ user_id: id, status: 'pending' }).first('id', 'requested_at', 'reason');
      return {
        ...toListItem(row),
        preferredLanguage: row.preferred_language,
        emailVerified: row.email_verified_at !== null,
        nearbyPromotionsOptIn: Boolean(row.nearby_promotions_opt_in),
        locationPermissionState: row.location_permission_state,
        stats: {
          ordersCount: Number(orders.orders_count),
          completedOrdersCount: Number(orders.completed_count ?? 0),
          completedSalesCentavos: Number(orders.completed_total),
          pointsEarned: Number(earned ?? 0),
        },
        deletionRequest: pending ? { id: pending.id, requestedAt: pending.requested_at.toISOString(), reason: pending.reason } : null,
      };
    },

    async orders(id, { limit, offset }) {
      await mustFind(db, id);
      return orderView(db, await db('orders').where({ user_id: id }).orderBy('id', 'desc').limit(limit).offset(offset));
    },

    async loyalty(id, { limit, offset }) {
      const row = await mustFind(db, id);
      const rows = await db('points_transactions as t').leftJoin('orders as o', 'o.id', 't.order_id')
        .where('t.user_id', id).orderBy('t.id', 'desc').limit(limit).offset(offset).select('t.*', 'o.order_number');
      return {
        balance: Number(row.points_balance ?? 0),
        items: rows.map((t) => ({
          id: t.id, type: t.type, points: t.points, orderNumber: t.order_number, note: t.note, createdAt: t.created_at.toISOString(),
        })),
      };
    },

    // The QR code itself is never shown here; only what happened to it.
    async redemptions(id, { limit, offset }) {
      await mustFind(db, id);
      const rows = await db('reward_redemptions as r').join('rewards as w', 'w.id', 'r.reward_id').leftJoin('users as s', 's.id', 'r.redeemed_by')
        .where('r.user_id', id).orderBy('r.id', 'desc').limit(limit).offset(offset)
        .select('r.*', 'w.name as reward_name', 's.full_name as redeemed_by_name');
      return rows.map((r) => ({
        id: r.id,
        rewardName: r.reward_name,
        points: r.points,
        status: r.status === 'active' && r.expires_at <= new Date() ? 'expired' : r.status,
        createdAt: r.created_at.toISOString(),
        redeemedAt: r.redeemed_at ? r.redeemed_at.toISOString() : null,
        redeemedBy: r.redeemed_by_name ?? null,
      }));
    },

    // Temporarily blocks the account. The customer cannot reactivate it by logging in, because the owner did it.
    // Owner correction of a customer's points. Never takes the balance below zero.
    async adjustPoints(actor, id, { points, reason }, client) {
      return db.transaction(async (trx) => {
        const row = await mustFind(trx, id, { forUpdate: true });
        if (!['active', 'restricted', 'deactivated'].includes(row.status)) {
          throw new AppError(409, 'INVALID_ACCOUNT_STATE', `This account is ${row.status}, so its points cannot be changed.`);
        }
        const before = await balanceOf(trx, id);
        if (before + points < 0) throw new AppError(409, 'NOT_ENOUGH_POINTS', `The customer has ${before} points, so ${-points} cannot be taken away.`);
        const [transactionId] = await trx('points_transactions').insert({ user_id: id, type: 'adjust', points, note: reason });
        await pointsAdjusted(trx, id, transactionId, points, reason);
        await recordAudit(trx, {
          actor, action: 'customer.points_adjust', entityType: 'user', entityId: id, metadata: { points, reason, balanceBefore: before, balanceAfter: before + points }, ...client,
        });
        return { balance: before + points };
      });
    },

    deactivate(actor, id, { reason }, client) {
      return changeStatus.call(this, actor, id, { from: ['active'], to: 'deactivated', deactivatedBy: 'owner', action: 'customer.deactivate', reason }, client);
    },

    restrict(actor, id, { reason }, client) {
      return changeStatus.call(this, actor, id, { from: ['active', 'deactivated'], to: 'restricted', action: 'customer.restrict', reason }, client);
    },

    // Lifts a deactivation or restriction. A pending deletion request is handled separately.
    reactivate(actor, id, { reason } = {}, client) {
      return changeStatus.call(this, actor, id, { from: ['deactivated', 'restricted'], to: 'active', action: 'customer.reactivate', reason }, client);
    },
  };
}
