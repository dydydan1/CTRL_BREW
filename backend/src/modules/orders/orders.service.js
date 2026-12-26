import { AppError } from '../../utils/AppError.js';
import { localDate } from '../settings/schedule.js';
import { createQuoteService } from './quote.service.js';
import { createSettingsService } from '../settings/settings.service.js';
import { view } from './orders.view.js';

const orderNumber = (date, n) => `${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}-${String(n).padStart(3, '0')}`;

// The table or counter a QR code belongs to, only while it is switched on.
export async function findActivePoint(conn, token) {
  const point = await conn('service_points').where({ token, is_active: true }).first();
  if (!point) throw new AppError(404, 'SERVICE_POINT_NOT_FOUND', 'This QR code is not active. Ask staff for help.');
  return point;
}

export function createOrdersService({ db }) {
  const findByRequest = (userId, key) => db('orders').where({ user_id: userId, client_request_id: key }).first();

  async function place(user, body, now) {
    return db.transaction(async (trx) => {
      // Prices and availability are checked again here, inside the transaction, never trusted from the earlier quote.
      const quote = await createQuoteService({ db: trx }).quote(body, now, user.id);
      const { timezone } = await createSettingsService({ db: trx }).read();
      const account = await trx('users').where({ id: user.id }).first('full_name');

      const point = body.servicePointToken ? await findActivePoint(trx, body.servicePointToken) : null;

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
        service_point_id: point?.id ?? null,
        guest_token: body.guestToken ?? null,
        guest_email: body.guestEmail ?? null,
        customer_name: account.full_name,
        order_type: quote.orderType,
        scheduled_for: quote.scheduledFor ? new Date(quote.scheduledFor) : null,
        subtotal_centavos: quote.subtotalCentavos,
        total_centavos: quote.totalCentavos,
        discount_centavos: quote.discountCentavos,
        promotion_id: quote.promotion?.id ?? null,
        promotion_title: quote.promotion?.title ?? null,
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
          note: line.note ?? null,
        });
        const rows = line.selections.flatMap((s) => s.choices.map((c) => ({
          order_item_id: itemId, group_name: s.optionGroupName, choice_name: c.name, price_delta_centavos: c.priceDeltaCentavos,
        })));
        if (rows.length) await trx('order_item_options').insert(rows);
      }

      if (quote.promotion) {
        await trx('promotion_usages').insert({
          promotion_id: quote.promotion.id, order_id: orderId, user_id: user.id, discount_centavos: quote.discountCentavos,
        });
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

    // Only while Pending (spec rule 3). The conditional update decides, so a staff confirmation at the same moment wins or loses cleanly.
    async cancelMine(user, id) {
      await db.transaction(async (trx) => {
        const order = await trx('orders').where({ id, user_id: user.id }).first('id');
        if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
        const changed = await trx('orders').where({ id, status: 'pending' }).update({ status: 'cancelled' });
        if (changed === 0) throw new AppError(409, 'ORDER_NOT_CANCELLABLE', 'Only an order that is still Pending can be cancelled.');
        await trx('order_status_history').insert({
          order_id: id, from_status: 'pending', to_status: 'cancelled', actor_user_id: user.id, actor_role: user.role,
        });
      });
      return this.getMine(user, id);
    },

    async getMine(user, id) {
      const order = await db('orders').where({ id, user_id: user.id }).first();
      if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      return (await view(db, [order]))[0];
    },
  };
}
