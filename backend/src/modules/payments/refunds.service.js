import { refundFailed, refundSucceeded } from '../notifications/events.js';
import { reverseIfEarned } from '../loyalty/points.service.js';
import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';

const XENDIT_REASONS = {
  requested_by_customer: 'REQUESTED_BY_CUSTOMER', cancellation: 'CANCELLATION', duplicate: 'DUPLICATE', other: 'OTHERS',
};
const SYSTEM = { id: null, role: 'system' };

const toRefund = (row) => ({
  id: row.id, paymentId: row.payment_id, orderId: row.order_id, amountCentavos: row.amount_centavos, reason: row.reason,
  note: row.note, status: row.status, failureCode: row.failure_code,
  refundedAt: row.refunded_at ? row.refunded_at.toISOString() : null, createdAt: row.created_at.toISOString(),
});

export function createRefundsService({ db, xendit }) {
  const audit = (trx, actor, action, id, metadata, client) => recordAudit(trx, {
    actor, action, entityType: 'refund', entityId: id, metadata, ...client,
  });

  const mustFind = async (conn, id, { forUpdate = false } = {}) => {
    const query = conn('refunds').where({ id });
    const row = await (forUpdate ? query.forUpdate() : query).first();
    if (!row) throw new AppError(404, 'REFUND_NOT_FOUND', 'Refund not found.');
    return row;
  };

  // Moves a refund to Refunded and keeps the order's payment status in step. Safe to call twice.
  async function markRefunded(trx, refund, actor, processedBy, now, client) {
    const changed = await trx('refunds').where({ id: refund.id }).whereIn('status', ['pending_refund', 'processing'])
      .update({ status: 'refunded', refunded_at: now, processed_by: processedBy });
    if (changed === 0) return;
    const payment = await trx('payments').where({ id: refund.payment_id }).first();
    const [{ total }] = await trx('refunds').where({ payment_id: payment.id, status: 'refunded' }).sum({ total: 'amount_centavos' });
    const full = Number(total) >= payment.amount_centavos;
    await trx('orders').where({ id: refund.order_id }).update({ payment_status: full ? 'refunded' : 'partially_refunded' });
    const takenBack = full ? await reverseIfEarned(trx, refund.order_id) : 0;
    await audit(trx, actor, 'refund.refunded', refund.id, { amountCentavos: refund.amount_centavos, ...(takenBack ? { pointsTakenBack: takenBack } : {}) }, client);
    await refundSucceeded(trx, refund);
  }

  return {
    async create(actor, { paymentId, amountCentavos, reason, note }, client) {
      return db.transaction(async (trx) => {
        const payment = await trx('payments').where({ id: paymentId }).forUpdate().first();
        if (!payment) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
        if (payment.status !== 'paid') throw new AppError(409, 'PAYMENT_NOT_REFUNDABLE', 'Only a paid payment can be refunded.');

        // Pending, processing and finished refunds all count, so the same money can never be refunded twice.
        const [{ used }] = await trx('refunds').where({ payment_id: paymentId }).whereNot({ status: 'failed' }).sum({ used: 'amount_centavos' });
        const left = payment.amount_centavos - Number(used ?? 0);
        const amount = amountCentavos ?? left;
        if (amount <= 0 || amount > left) {
          throw new AppError(409, 'REFUND_AMOUNT_TOO_HIGH', `At most ${left} centavos can still be refunded for this payment.`);
        }
        const [id] = await trx('refunds').insert({
          payment_id: paymentId, order_id: payment.order_id, amount_centavos: amount, reason, note: note ?? null, requested_by: actor.id,
        });
        await audit(trx, actor, 'refund.create', id, { paymentId, amountCentavos: amount, reason }, client);
        return toRefund(await trx('refunds').where({ id }).first());
      });
    },

    async list({ status }) {
      const query = db('refunds').orderBy('id', 'desc').limit(200);
      return (await (status ? query.where({ status }) : query)).map(toRefund);
    },

    async get(id) {
      return toRefund(await mustFind(db, id));
    },

    // Online payments: ask Xendit. The refund shows Refunded only when Xendit says so.
    async process(actor, id, client, now = new Date()) {
      const { refund, payment } = await db.transaction(async (trx) => {
        const row = await mustFind(trx, id, { forUpdate: true });
        if (row.status !== 'pending_refund') throw new AppError(409, 'REFUND_NOT_PENDING', `This refund is already ${row.status}.`);
        const pay = await trx('payments').where({ id: row.payment_id }).first();
        if (pay.method === 'cash') throw new AppError(409, 'REFUND_IS_MANUAL', 'A cash payment is refunded by handing the cash back. Use complete-cash.');
        if (!pay.provider_payment_id) throw new AppError(409, 'REFUND_NOT_POSSIBLE', 'This payment has no Xendit payment id, so it cannot be refunded online.');
        await trx('refunds').where({ id }).update({ status: 'processing', processed_by: actor.id });
        return { refund: row, payment: pay };
      });

      let result;
      try {
        result = await xendit.client.createRefund({
          referenceId: `rf-${id}`,
          paymentId: payment.provider_payment_id,
          amountCentavos: refund.amount_centavos,
          reason: XENDIT_REASONS[refund.reason],
        });
      } catch (error) {
        // Nothing was confirmed. Back to Pending Refund; retrying uses the same reference id, so Xendit can refuse a duplicate.
        await db('refunds').where({ id, status: 'processing' }).update({ status: 'pending_refund' });
        throw error;
      }

      await db.transaction(async (trx) => {
        await trx('refunds').where({ id }).update({ provider_refund_id: result.refundId });
        const current = await mustFind(trx, id, { forUpdate: true });
        if (result.status === 'SUCCEEDED') await markRefunded(trx, current, actor, actor.id, now, client);
        else if (result.status === 'FAILED') {
          await trx('refunds').where({ id, status: 'processing' }).update({ status: 'failed', failure_code: result.failureCode });
          await audit(trx, actor, 'refund.failed', id, { failureCode: result.failureCode }, client);
          await refundFailed(trx, current);
        } else await audit(trx, actor, 'refund.processing', id, { providerRefundId: result.refundId }, client);
      });
      return this.get(id);
    },

    // Cash: the owner confirms the money was handed back.
    async completeCash(actor, id, client, now = new Date()) {
      await db.transaction(async (trx) => {
        const row = await mustFind(trx, id, { forUpdate: true });
        if (row.status !== 'pending_refund') throw new AppError(409, 'REFUND_NOT_PENDING', `This refund is already ${row.status}.`);
        const pay = await trx('payments').where({ id: row.payment_id }).first();
        if (pay.method !== 'cash') throw new AppError(409, 'REFUND_IS_ONLINE', 'An online payment is refunded through Xendit. Use process.');
        await markRefunded(trx, row, actor, actor.id, now, client);
      });
      return this.get(id);
    },

    // Xendit webhook (refund.succeeded / refund.failed). Matches our own reference id; repeats change nothing.
    async handleWebhook(body, now = new Date()) {
      const data = body?.data ?? {};
      const match = /^rf-(\d+)$/.exec(String(data.reference_id ?? ''));
      if (!match) return { handled: false };
      await db.transaction(async (trx) => {
        const row = await trx('refunds').where({ id: Number(match[1]) }).forUpdate().first();
        if (!row || !['pending_refund', 'processing'].includes(row.status)) return;
        if (data.refund_id && !row.provider_refund_id) await trx('refunds').where({ id: row.id }).update({ provider_refund_id: data.refund_id });
        if (body.event === 'refund.succeeded') await markRefunded(trx, row, SYSTEM, null, now, {});
        else if (body.event === 'refund.failed') {
          await trx('refunds').where({ id: row.id }).update({ status: 'failed', failure_code: data.failure_code ?? null });
          await audit(trx, SYSTEM, 'refund.failed', row.id, { failureCode: data.failure_code }, {});
          await refundFailed(trx, row);
        }
      });
      return { handled: true };
    },
  };
}
