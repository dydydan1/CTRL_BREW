import { timeProposed } from '../notifications/events.js';
import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { checkScheduledTime } from '../settings/schedule.js';
import { createSettingsService } from '../settings/settings.service.js';

const notFound = () => new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');

// Alternative pickup times (spec rules 8-11). An order with no response simply stays Pending.
export function createProposalsService({ db }) {
  const settingsOf = (conn) => createSettingsService({ db: conn }).read();

  // The time must pass the same rules as a customer's own scheduled time.
  async function requireValidTime(conn, when, now) {
    const problem = checkScheduledTime(await settingsOf(conn), when, now);
    if (problem) throw new AppError(422, problem.code, problem.message);
  }

  async function lockPending(trx, where) {
    const order = await trx('orders').where(where).forUpdate().first();
    if (!order) throw notFound();
    return order;
  }

  return {
    // Staff: suggest another time for a Pending scheduled order. A newer suggestion replaces the older open one.
    async propose(actor, orderId, { proposedFor, note }, client, now = new Date()) {
      const when = new Date(proposedFor);
      await db.transaction(async (trx) => {
        const order = await lockPending(trx, { id: orderId });
        if (order.status !== 'pending' || !order.scheduled_for) {
          throw new AppError(409, 'PROPOSAL_NOT_ALLOWED', 'Only a Pending scheduled order can get an alternative time.');
        }
        await requireValidTime(trx, when, now);
        await trx('order_time_proposals').where({ order_id: orderId, status: 'open' }).update({ status: 'superseded', responded_at: now });
        const [proposalId] = await trx('order_time_proposals').insert({ order_id: orderId, proposed_for: when, note: note ?? null, proposed_by: actor.id });
        await timeProposed(trx, orderId, proposalId, when);
        await recordAudit(trx, {
          actor, action: 'order.time_proposed', entityType: 'order', entityId: orderId, metadata: { proposedFor, note }, ...client,
        });
      });
    },

    // Customer accepts: the order takes the new time and becomes Confirmed.
    async accept(user, orderId, now = new Date()) {
      await db.transaction(async (trx) => {
        const order = await lockPending(trx, { id: orderId, user_id: user.id });
        const proposal = await trx('order_time_proposals').where({ order_id: orderId, status: 'open' }).forUpdate().first();
        if (order.status !== 'pending' || !proposal) throw new AppError(409, 'NO_OPEN_PROPOSAL', 'There is no alternative time waiting for your answer.');
        // The offer may have gone stale while the customer was away.
        await requireValidTime(trx, proposal.proposed_for, now);
        await trx('orders').where({ id: orderId }).update({ status: 'confirmed', scheduled_for: proposal.proposed_for });
        await trx('order_time_proposals').where({ id: proposal.id }).update({ status: 'accepted', responded_at: now });
        await trx('order_status_history').insert({
          order_id: orderId, from_status: 'pending', to_status: 'confirmed', actor_user_id: user.id, actor_role: user.role,
          note: 'Customer accepted the alternative pickup time',
        });
      });
    },

    // Customer declines; they may ask for a different time, which goes back to the shop for review.
    async decline(user, orderId, { requestedFor }, now = new Date()) {
      await db.transaction(async (trx) => {
        const order = await lockPending(trx, { id: orderId, user_id: user.id });
        const proposal = await trx('order_time_proposals').where({ order_id: orderId, status: 'open' }).forUpdate().first();
        if (order.status !== 'pending' || !proposal) throw new AppError(409, 'NO_OPEN_PROPOSAL', 'There is no alternative time waiting for your answer.');
        const requested = requestedFor ? new Date(requestedFor) : null;
        if (requested) {
          await requireValidTime(trx, requested, now);
          await trx('orders').where({ id: orderId }).update({ scheduled_for: requested });
        }
        await trx('order_time_proposals').where({ id: proposal.id }).update({ status: 'declined', requested_for: requested, responded_at: now });
      });
    },
  };
}
