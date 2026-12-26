import { pointsEarned, pointsReversed } from '../notifications/events.js';

export const POINTS_PER_ORDER = 5;

// Paid, or partly refunded. A fully refunded order earns nothing.
const PAID = ['paid', 'partially_refunded'];

// Called inside the transaction that completes an order or confirms its payment. Safe to call any number of times:
// points are earned once, and only when the order is both Completed and paid, whichever happens last.
export async function awardIfEligible(trx, orderId) {
  const order = await trx('orders').where({ id: orderId }).first();
  if (!order || order.status !== 'completed' || !PAID.includes(order.payment_status)) return false;
  // Guests have no account to hold points.
  if (await trx('guest_profiles').where({ user_id: order.user_id }).first('user_id')) return false;
  // Guests have no account to hold points.
  if (await trx('guest_profiles').where({ user_id: order.user_id }).first('user_id')) return false;
  const already = await trx('points_transactions').where({ order_id: orderId, type: 'earn' }).first('id');
  if (already) return false;
  await trx('points_transactions').insert({
    user_id: order.user_id, type: 'earn', points: POINTS_PER_ORDER, order_id: orderId, note: `Order ${order.order_number}`,
  });
  await pointsEarned(trx, orderId, POINTS_PER_ORDER);
  return true;
}

// The balance is always the sum of the ledger. (customer_profiles.points_balance is not kept up to date and is not used.)
// Use as a select column; `u` must be the users table alias in the query.
export const balanceColumn = (conn) => conn.raw('(SELECT COALESCE(SUM(points), 0) FROM points_transactions WHERE user_id = u.id) AS points_balance');

// Called when an order has been fully refunded. Takes back the points that order earned, once, but never more than the
// customer still has: a balance never goes below zero. Safe to call twice.
export async function reverseIfEarned(trx, orderId) {
  const order = await trx('orders').where({ id: orderId }).first('id', 'user_id', 'order_number');
  await trx('users').where({ id: order.user_id }).forUpdate().first('id');
  const earned = await trx('points_transactions').where({ order_id: orderId, type: 'earn' }).first('points');
  if (!earned) return 0;
  if (await trx('points_transactions').where({ order_id: orderId, type: 'reverse' }).first('id')) return 0;
  const take = Math.min(earned.points, await balanceOf(trx, order.user_id));
  if (take <= 0) return 0;
  await trx('points_transactions').insert({
    user_id: order.user_id, type: 'reverse', points: -take, order_id: orderId, note: `Refund of order ${order.order_number}`,
  });
  await pointsReversed(trx, orderId, take);
  return take;
}

export async function balanceOf(conn, userId) {
  const [{ total }] = await conn('points_transactions').where({ user_id: userId }).sum({ total: 'points' });
  return Number(total ?? 0);
}

export function createPointsService({ db }) {
  return {
    async summary(userId) {
      const [{ earned, redeemed }] = await db('points_transactions').where({ user_id: userId }).select(
        db.raw("COALESCE(SUM(CASE WHEN type = 'earn' THEN points END), 0) AS earned"),
        db.raw("COALESCE(SUM(CASE WHEN type = 'redeem' THEN -points END), 0) AS redeemed"),
      );
      return { balance: await balanceOf(db, userId), pointsEarned: Number(earned), pointsRedeemed: Number(redeemed) };
    },

    async history(userId, { limit, offset }) {
      const rows = await db('points_transactions as t').leftJoin('orders as o', 'o.id', 't.order_id')
        .where('t.user_id', userId).orderBy('t.id', 'desc').limit(limit).offset(offset)
        .select('t.*', 'o.order_number');
      return rows.map((row) => ({
        id: row.id, type: row.type, points: row.points, orderNumber: row.order_number, note: row.note, createdAt: row.created_at.toISOString(),
      }));
    },
  };
}
