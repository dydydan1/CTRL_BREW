import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { paymentNotCompleted, paymentPaid } from '../notifications/events.js';
import { awardIfEligible } from '../loyalty/points.service.js';
import { sendGuestReceipt } from './receipt.js';

// Online payment opens once the shop has confirmed the order (DAN's decision).
const PAYABLE = ['confirmed', 'preparing', 'ready_for_pickup'];
const CHANNELS = { gcash: 'GCASH', maya: 'PAYMAYA' };
const EXPIRY_MINUTES = 15;
const SYSTEM = { id: null, role: 'system' };

const publicView = (row) => ({
  paymentId: row.id, orderId: row.order_id, method: row.method, status: row.status, amountCentavos: row.amount_centavos,
  checkoutUrl: row.checkout_url, expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
});

export function createOnlineService({ db, xendit, mailer }) {
  const { client } = xendit;

  // Asks Xendit for the real status and moves the payment on if it has finished. Safe to repeat.
  async function settle(payment, now, data) {
    const real = await client.getPaymentRequest(payment.provider_reference);
      const outcome = { SUCCEEDED: 'paid', FAILED: 'failed', EXPIRED: 'expired', CANCELED: 'expired' }[real.status];
      if (!outcome) return { handled: true, status: real.status };

      await db.transaction(async (trx) => {
        const order = await trx('orders').where({ id: payment.order_id }).forUpdate().first();
        // Only the first webhook can move a payment out of pending; a repeat changes nothing.
        const changed = await trx('payments').where({ id: payment.id, status: 'pending' }).update({
          status: outcome,
          paid_at: outcome === 'paid' ? now : null,
          provider_payment_id: data.payment_id ?? real.latestPaymentId,
          failure_code: outcome === 'paid' ? null : (data.failure_code ?? real.failureCode),
        });
        if (changed === 0) return;
        if (outcome !== 'paid') {
          await paymentNotCompleted(trx, order.id, payment.id);
          return;
        }

        if (order.payment_status === 'unpaid') {
          await trx('orders').where({ id: order.id }).update({ payment_status: 'paid' });
          await paymentPaid(trx, order.id, payment.id);
          await awardIfEligible(trx, order.id);
          await recordAudit(trx, { actor: SYSTEM, action: 'payment.online_paid', entityType: 'order', entityId: order.id, metadata: { paymentId: payment.id } });
        } else {
          // Paid twice (for example cash was taken while the customer paid online): flag it for a refund.
          await recordAudit(trx, { actor: SYSTEM, action: 'payment.paid_twice', entityType: 'order', entityId: order.id, metadata: { paymentId: payment.id } });
        }
      });
    // Does nothing unless this order is a guest's with an email still waiting.
    if (outcome === 'paid') await sendGuestReceipt(db, mailer, payment.order_id);
    return { handled: true, status: real.status };
  }

  return {
    // Customer starts a GCash or Maya payment; the answer holds the link to open.
    async start(user, orderId, method, now = new Date()) {
      if (!xendit.successUrl || !xendit.failureUrl) throw new AppError(503, 'PAYMENTS_NOT_CONFIGURED', 'Online payment is not available right now.');

      const { row, reused } = await db.transaction(async (trx) => {
        const order = await trx('orders').where({ id: orderId, user_id: user.id }).forUpdate().first();
        if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
        if (!PAYABLE.includes(order.status)) throw new AppError(409, 'ORDER_NOT_PAYABLE', 'You can pay once the shop has confirmed your order.');
        if (order.payment_status !== 'unpaid') throw new AppError(409, 'ALREADY_PAID', 'This order is already paid.');

        await trx('payments').where({ order_id: orderId, status: 'pending' }).where('expires_at', '<=', now).update({ status: 'expired' });
        const open = await trx('payments').where({ order_id: orderId, status: 'pending', provider: 'xendit' }).first();
        if (open) {
          // Tapping Pay twice gives the same link, never a second payment.
          if (!open.checkout_url) throw new AppError(409, 'PAYMENT_IN_PROGRESS', 'Your payment is being set up. Try again in a moment.');
          return { row: open, reused: true };
        }

        const [id] = await trx('payments').insert({
          order_id: orderId, method, status: 'pending', amount_centavos: order.total_centavos, provider: 'xendit',
          expires_at: new Date(now.getTime() + EXPIRY_MINUTES * 60_000),
        });
        return { row: { ...(await trx('payments').where({ id }).first()), order_number: order.order_number }, reused: false };
      });
      if (reused) return publicView(row);

      // The provider call happens outside the transaction so a slow network never holds database locks.
      try {
        const created = await client.createPaymentRequest({
          referenceId: `pay-${row.id}`,
          amountCentavos: row.amount_centavos,
          channelCode: CHANNELS[method],
          successUrl: xendit.successUrl,
          failureUrl: xendit.failureUrl,
          description: `Order ${row.order_number}`,
        });
        await db('payments').where({ id: row.id }).update({ provider_reference: created.paymentRequestId, checkout_url: created.checkoutUrl });
        return publicView({ ...row, checkout_url: created.checkoutUrl });
      } catch (error) {
        await db('payments').where({ id: row.id }).update({ status: 'failed', failure_code: 'PROVIDER_ERROR' });
        throw error;
      }
    },

    // Called by the Xendit webhook. The body only tells us which payment to look at; the status comes from Xendit itself.
    async handleWebhook(body, now = new Date()) {
      const data = body?.data ?? {};
      const match = /^pay-(\d+)$/.exec(String(data.reference_id ?? ''));
      const payment = match
        ? await db('payments').where({ id: Number(match[1]), provider: 'xendit' }).first()
        : data.payment_request_id && await db('payments').where({ provider: 'xendit', provider_reference: data.payment_request_id }).first();
      if (!payment?.provider_reference) return { handled: false };
      if (payment.status !== 'pending') return { handled: true, duplicate: true };

      return settle(payment, now, data);
    },

    // The customer asks "did my payment go through?" without waiting for the webhook. The real status comes from Xendit.
    async check(user, orderId, now = new Date()) {
      const payment = await db('payments as p').join('orders as o', 'o.id', 'p.order_id')
        .where({ 'p.order_id': orderId, 'o.user_id': user.id, 'p.provider': 'xendit', 'p.status': 'pending' })
        .orderBy('p.id', 'desc').first('p.*');
      if (!payment?.provider_reference) throw new AppError(404, 'NO_OPEN_PAYMENT', 'There is no online payment waiting for this order.');
      const result = await settle(payment, now, {});
      const current = await db('payments').where({ id: payment.id }).first('status');
      return { paymentId: payment.id, status: current.status, providerStatus: result.status ?? null };
    },
  };
}
