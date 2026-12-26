import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { awardIfEligible } from '../loyalty/points.service.js';
import { paymentPaid } from '../notifications/events.js';
import { sendGuestReceipt } from './receipt.js';

// An order has to be reviewed (Confirmed or later) before money is taken for it.
const PAYABLE = ['confirmed', 'preparing', 'ready_for_pickup', 'completed'];

export function createCashService({ db, mailer }) {
  return {
    // Staff confirm the shop really received the cash. Completing an order never does this by itself.
    async verify(actor, orderId, client, now = new Date()) {
      const paid = await db.transaction(async (trx) => {
        const order = await trx('orders').where({ id: orderId }).forUpdate().first();
        if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
        if (!PAYABLE.includes(order.status)) {
          throw new AppError(409, 'ORDER_NOT_PAYABLE', 'Only a confirmed order can be marked as paid.');
        }
        if (order.payment_status !== 'unpaid') throw new AppError(409, 'ALREADY_PAID', 'This order is already paid.');

        const [id] = await trx('payments').insert({
          order_id: orderId, method: 'cash', status: 'paid', amount_centavos: order.total_centavos, verified_by: actor.id, paid_at: now,
        });
        await trx('orders').where({ id: orderId }).update({ payment_status: 'paid' });
        await paymentPaid(trx, orderId, id);
        await awardIfEligible(trx, orderId);
        await recordAudit(trx, {
          actor, action: 'payment.cash_verified', entityType: 'order', entityId: orderId,
          metadata: { paymentId: id, amountCentavos: order.total_centavos }, ...client,
        });
        return { id, orderId, method: 'cash', status: 'paid', amountCentavos: order.total_centavos, paidAt: now.toISOString() };
      });
      await sendGuestReceipt(db, mailer, orderId);
      return paid;
    },
  };
}
