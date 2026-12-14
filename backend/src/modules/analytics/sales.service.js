import { periodKey, periodsIn, toRange } from './range.js';

// Rules every figure follows:
// - A sale is an order that reached Completed, dated by the day it was completed (Philippine time).
//   Pending, cancelled and rejected orders are never counted as sales.
// - Gross sales = item totals before discounts. Net revenue = gross - discounts - refunds.
// - A refund counts on the day it was refunded, and only when the order was a completed sale.
const MANILA = "CONVERT_TZ(?, '+00:00', '+08:00')";
const ORDER_STATUSES = ['pending', 'confirmed', 'preparing', 'ready_for_pickup', 'completed', 'rejected', 'cancelled'];
const n = (value) => Number(value ?? 0);

export function createSalesService({ db }) {
  // Completed orders with the moment they were completed.
  const sales = (range) => db('order_status_history as h').join('orders as o', 'o.id', 'h.order_id')
    .where('h.to_status', 'completed').where('h.created_at', '>=', range.start).where('h.created_at', '<', range.end);
  const refunded = (range) => db('refunds as r').join('orders as o', 'o.id', 'r.order_id')
    .where('r.status', 'refunded').where('o.status', 'completed').where('r.refunded_at', '>=', range.start).where('r.refunded_at', '<', range.end);
  const dayOf = (column) => `DATE_FORMAT(${MANILA.replace('?', column)}, '%Y-%m-%d')`;

  const money = (gross, discounts, refunds) => ({
    grossSalesCentavos: gross, discountsCentavos: discounts, refundsCentavos: refunds, netRevenueCentavos: gross - discounts - refunds,
  });

  return {
    async revenue(query) {
      const range = toRange(query);
      const { interval } = query;
      const soldRows = await sales(range).groupByRaw(dayOf('h.created_at')).select(db.raw(`${dayOf('h.created_at')} AS day`))
        .count({ orders: '*' }).sum({ gross: 'o.subtotal_centavos', discounts: 'o.discount_centavos' });
      const refundRows = await refunded(range).groupByRaw(dayOf('r.refunded_at')).select(db.raw(`${dayOf('r.refunded_at')} AS day`)).sum({ refunds: 'r.amount_centavos' });

      const buckets = new Map(periodsIn(range, interval).map((key) => [key, { orders: 0, gross: 0, discounts: 0, refunds: 0 }]));
      const asDay = String;
      for (const row of soldRows) {
        const bucket = buckets.get(periodKey(asDay(row.day), interval));
        bucket.orders += n(row.orders); bucket.gross += n(row.gross); bucket.discounts += n(row.discounts);
      }
      for (const row of refundRows) buckets.get(periodKey(asDay(row.day), interval)).refunds += n(row.refunds);

      const series = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, b]) => ({
        period, completedOrders: b.orders, ...money(b.gross, b.discounts, b.refunds),
      }));
      const total = series.reduce((sum, row) => ({
        completedOrders: sum.completedOrders + row.completedOrders, gross: sum.gross + row.grossSalesCentavos,
        discounts: sum.discounts + row.discountsCentavos, refunds: sum.refunds + row.refundsCentavos,
      }), { completedOrders: 0, gross: 0, discounts: 0, refunds: 0 });
      return {
        range: { from: range.from, to: range.to }, interval, timezone: 'Asia/Manila', series,
        totals: { completedOrders: total.completedOrders, ...money(total.gross, total.discounts, total.refunds) },
      };
    },

    // Every order placed in the range (by the day it was placed), whatever happened to it.
    async orders(query) {
      const range = toRange(query);
      const rows = await db('orders').where('created_at', '>=', range.start).where('created_at', '<', range.end)
        .groupBy('status', 'order_type').select('status', 'order_type').count({ n: '*' });
      const byStatus = Object.fromEntries(ORDER_STATUSES.map((status) => [status, 0]));
      const byType = { dine_in: { orders: 0, completed: 0 }, takeout: { orders: 0, completed: 0 } };
      let total = 0;
      for (const row of rows) {
        byStatus[row.status] += n(row.n);
        byType[row.order_type].orders += n(row.n);
        if (row.status === 'completed') byType[row.order_type].completed += n(row.n);
        total += n(row.n);
      }
      return { range: { from: range.from, to: range.to }, timezone: 'Asia/Manila', totalOrders: total, byStatus, byType };
    },

    async payments(query) {
      const range = toRange(query);
      const paid = await sales(range).join('payments as p', 'p.order_id', 'o.id').where('p.status', 'paid')
        .groupBy('p.method').select('p.method').count({ n: '*' }).sum({ amount: 'p.amount_centavos' });
      const back = await refunded(range).join('payments as p', 'p.id', 'r.payment_id').groupBy('p.method').select('p.method').sum({ amount: 'r.amount_centavos' });
      const methods = new Map();
      const entry = (method) => {
        if (!methods.has(method)) methods.set(method, { method, paymentsCount: 0, paidCentavos: 0, refundedCentavos: 0 });
        return methods.get(method);
      };
      for (const row of paid) { const e = entry(row.method); e.paymentsCount = n(row.n); e.paidCentavos = n(row.amount); }
      for (const row of back) entry(row.method).refundedCentavos = n(row.amount);
      const items = [...methods.values()].map((e) => ({ ...e, netCentavos: e.paidCentavos - e.refundedCentavos })).sort((a, b) => b.paidCentavos - a.paidCentavos);
      return { range: { from: range.from, to: range.to }, timezone: 'Asia/Manila', methods: items };
    },
  };
}
