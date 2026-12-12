import { AppError } from '../../utils/AppError.js';
import { localDate } from '../settings/schedule.js';
import { createQuoteService } from './quote.service.js';
import { createSettingsService } from '../settings/settings.service.js';

const orderNumber = (date, n) => `${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}-${String(n).padStart(3, '0')}`;

export function createOrdersService({ db }) {
  async function view(conn, orders) {
    if (orders.length === 0) return [];
    const ids = orders.map((o) => o.id);
    const items = await conn('order_items').whereIn('order_id', ids).orderBy('id');
    const options = items.length
      ? await conn('order_item_options').whereIn('order_item_id', items.map((i) => i.id)).orderBy('id')
      : [];
    return orders.map((o) => ({
      id: o.id,
      orderNumber: o.order_number,
      status: o.status,
      paymentStatus: o.payment_status,
      orderType: o.order_type,
      customerName: o.customer_name,
      scheduledFor: o.scheduled_for ? o.scheduled_for.toISOString() : null,
      requiresReview: o.scheduled_for !== null,
      items: items.filter((i) => i.order_id === o.id).map((i) => ({
        productId: i.product_id,
        name: i.product_name,
        quantity: i.quantity,
        unitPriceCentavos: i.unit_price_centavos,
        lineTotalCentavos: i.line_total_centavos,
        options: options.filter((x) => x.order_item_id === i.id).map((x) => ({
          groupName: x.group_name, choiceName: x.choice_name, priceDeltaCentavos: x.price_delta_centavos,
        })),
      })),
      subtotalCentavos: o.subtotal_centavos,
      totalCentavos: o.total_centavos,
      createdAt: o.created_at.toISOString(),
    }));
  }

  const findByRequest = (userId, key) => db('orders').where({ user_id: userId, client_request_id: key }).first();

  async function place(user, body, now) {
    return db.transaction(async (trx) => {
      // Prices and availability are checked again here, inside the transaction, never trusted from the earlier quote.
      const quote = await createQuoteService({ db: trx }).quote(body, now);
      const { timezone } = await createSettingsService({ db: trx }).read();
      const account = await trx('users').where({ id: user.id }).first('full_name');

      const day = localDate(now, timezone);
      await trx.raw(
        'INSERT INTO order_counters (order_date, last_number) VALUES (?, LAST_INSERT_ID(1)) '
        + 'ON DUPLICATE KEY UPDATE last_number = LAST_INSERT_ID(last_number + 1)',
        [day],
      );
      const [[{ n }]] = await trx.raw('SELECT LAST_INSERT_ID() AS n');

      const [orderId] = await trx('orders').insert({
        order_number: orderNumber(day, n),
        user_id: user.id,
        customer_name: account.full_name,
        order_type: quote.orderType,
        scheduled_for: quote.scheduledFor ? new Date(quote.scheduledFor) : null,
        subtotal_centavos: quote.subtotalCentavos,
        total_centavos: quote.totalCentavos,
        client_request_id: body.clientRequestId,
      });

      for (const line of quote.items) {
        const [itemId] = await trx('order_items').insert({
          order_id: orderId,
          product_id: line.productId,
          product_name: line.name,
          quantity: line.quantity,
          unit_price_centavos: line.unitPriceCentavos,
          line_total_centavos: line.lineTotalCentavos,
        });
        const rows = line.selections.flatMap((s) => s.choices.map((c) => ({
          order_item_id: itemId, group_name: s.optionGroupName, choice_name: c.name, price_delta_centavos: c.priceDeltaCentavos,
        })));
        if (rows.length) await trx('order_item_options').insert(rows);
      }

      await trx('order_status_history').insert({
        order_id: orderId, from_status: null, to_status: 'pending', actor_user_id: user.id, actor_role: user.role,
      });
      return orderId;
    });
  }

  return {
    // Returns { order, created }. Sending the same clientRequestId again returns the first order.
    async create(user, body, now = new Date()) {
      const existing = await findByRequest(user.id, body.clientRequestId);
      if (existing) return { order: (await view(db, [existing]))[0], created: false };
      try {
        const id = await place(user, body, now);
        return { order: (await view(db, [await db('orders').where({ id }).first()]))[0], created: true };
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        // Two identical requests raced; the other one won.
        return { order: (await view(db, [await findByRequest(user.id, body.clientRequestId)]))[0], created: false };
      }
    },

    async listMine(user) {
      return view(db, await db('orders').where({ user_id: user.id }).orderBy('id', 'desc').limit(50));
    },

    async getMine(user, id) {
      const order = await db('orders').where({ id, user_id: user.id }).first();
      if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      return (await view(db, [order]))[0];
    },
  };
}
