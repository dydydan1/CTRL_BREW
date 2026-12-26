import { logger } from '../../config/logger.js';

const peso = (centavos) => `PHP ${(centavos / 100).toFixed(2)}`;

// Emails a guest their receipt once the order is paid. Call after the payment is committed: a mail problem must never undo it.
export async function sendGuestReceipt(db, mailer, orderId) {
  try {
    const order = await db('orders').where({ id: orderId }).first();
    if (!order?.guest_email) return;
    const items = await db('order_items').where({ order_id: orderId }).orderBy('id');
    await mailer.send({
      to: order.guest_email,
      subject: `Your receipt from Top G Fog and Brew, order ${order.order_number}`,
      text: [
        `Hi ${order.customer_name},`,
        '',
        `We received your payment for order ${order.order_number}.`,
        '',
        ...items.map((i) => `${i.quantity} x ${i.product_name}  ${peso(i.line_total_centavos)}`),
        '',
        ...(order.discount_centavos ? [`Discount  -${peso(order.discount_centavos)}`] : []),
        `Total paid  ${peso(order.total_centavos)}`,
        '',
        'Thank you!',
      ].join('\n'),
    });
    // The address has done its job, so it is not kept.
    await db('orders').where({ id: orderId }).update({ guest_email: null });
  } catch (error) {
    logger.error({ err: error.message, orderId }, 'Guest receipt could not be sent');
  }
}
