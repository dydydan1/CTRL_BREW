import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { awardIfEligible } from '../loyalty/points.service.js';
import { orderStatusChanged } from '../notifications/events.js';
import { view } from './orders.view.js';

const ACTIVE = ['pending', 'confirmed', 'preparing', 'ready_for_pickup'];

// The only moves staff can make. Staff can cancel an order they already confirmed (for example out of stock); the customer can cancel only while Pending.
const TRANSITIONS = {
  pending: ['confirmed', 'rejected'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready_for_pickup', 'cancelled'],
  ready_for_pickup: ['completed'],
};

export function createQueueService({ db }) {
  return {
    // One shared queue for all staff: oldest first. Without a filter it shows orders still in progress.
    async list({ status }) {
      const query = db('orders').orderBy('id').limit(200);
      return view(db, await (status ? query.where({ status }) : query.whereIn('status', ACTIVE)));
    },

    async get(id) {
      const order = await db('orders').where({ id }).first();
      if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      const history = await db('order_status_history').where({ order_id: id }).orderBy('id');
      const payments = await db('payments as p').leftJoin('users as u', 'u.id', 'p.verified_by')
        .where('p.order_id', id).orderBy('p.id').select('p.*', 'u.full_name as verifier_name');
      return {
        ...(await view(db, [order]))[0],
        payments: payments.map((p) => ({
          id: p.id, method: p.method, status: p.status, amountCentavos: p.amount_centavos,
          paidAt: p.paid_at ? p.paid_at.toISOString() : null,
          verifiedBy: p.verified_by ? { id: p.verified_by, name: p.verifier_name } : null,
        })),
        history: history.map((h) => ({
          fromStatus: h.from_status, toStatus: h.to_status, actorRole: h.actor_role, note: h.note, createdAt: h.created_at.toISOString(),
        })),
      };
    },

    async changeStatus(actor, id, { expectedStatus, status, note }, client) {
      if (!TRANSITIONS[expectedStatus]?.includes(status)) {
        throw new AppError(409, 'INVALID_TRANSITION', `An order cannot go from ${expectedStatus} to ${status}.`);
      }
      if ((status === 'rejected' || status === 'cancelled') && !note) throw new AppError(400, 'VALIDATION_ERROR', 'Say why the order is rejected or cancelled.', [{ location: 'body', path: 'note', message: 'Required when rejecting or cancelling.' }]);

      await db.transaction(async (trx) => {
        // The WHERE on status makes two staff members acting at once safe: only one update can match.
        const changed = await trx('orders').where({ id, status: expectedStatus }).update({ status });
        if (changed === 0) {
          const exists = await trx('orders').where({ id }).first('status');
          if (!exists) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
          throw new AppError(409, 'ORDER_CHANGED', `This order is now ${exists.status}. Refresh and try again.`);
        }
        await trx('order_status_history').insert({
          order_id: id, from_status: expectedStatus, to_status: status, actor_user_id: actor.id, actor_role: actor.role, note: note ?? null,
        });
        await orderStatusChanged(trx, id, status, note);
        if (status === 'completed') await awardIfEligible(trx, id);
        await recordAudit(trx, {
          actor, action: 'order.status_change', entityType: 'order', entityId: id, metadata: { from: expectedStatus, to: status, note }, ...client,
        });
      });
      return this.get(id);
    },
  };
}
