import { toRange } from './range.js';

// Same rules as the sales reports: a sale is an order Completed in the range (Philippine days), and cancelled, rejected
// or unfinished orders never count. Nothing here is estimated: a figure is a count or sum of stored records.
const n = (value) => Number(value ?? 0);
const NOT_DROPPED = ['pending', 'confirmed', 'preparing', 'ready_for_pickup', 'completed'];

export function createInsightsService({ db }) {
  const completedIn = (range) => db('order_status_history as h').join('orders as o', 'o.id', 'h.order_id')
    .where('h.to_status', 'completed').where('h.created_at', '>=', range.start).where('h.created_at', '<', range.end);
  const meta = (range) => ({ range: { from: range.from, to: range.to }, timezone: 'Asia/Manila' });

  return {
    // Quantity counts every unit sold, including free items given by a promotion.
    async products(query) {
      const range = toRange(query);
      const sold = () => completedIn(range).join('order_items as i', 'i.order_id', 'o.id').whereNotNull('i.product_id')
        .groupBy('i.product_id').select('i.product_id').sum({ quantity: 'i.quantity', sales: 'i.line_total_centavos' });
      const shape = (row) => ({ productId: row.id, name: row.name, quantitySold: n(row.quantity), salesCentavos: n(row.sales) });
      const bestRows = await db('products as p').join(sold().as('s'), 's.product_id', 'p.id')
        .select('p.id', 'p.name', 's.quantity', 's.sales').orderBy([{ column: 's.quantity', order: 'desc' }, { column: 's.sales', order: 'desc' }, { column: 'p.name' }]).limit(query.limit);
      // Least selling covers every product still on the menu, so one nobody bought shows as zero.
      const leastRows = await db('products as p').leftJoin(sold().as('s'), 's.product_id', 'p.id').whereNull('p.archived_at')
        .select('p.id', 'p.name', 's.quantity', 's.sales').orderByRaw('COALESCE(s.quantity, 0) ASC, p.name ASC').limit(query.limit);
      return { ...meta(range), bestSelling: bestRows.map(shape), leastSelling: leastRows.map(shape) };
    },

    // New = customer accounts created in the range. Active = customers who placed an order in the range that was not cancelled or rejected.
    async customers(query) {
      const range = toRange(query);
      const customers = () => db('users as u').join('roles as r', 'r.id', 'u.role_id').where('r.code', 'customer');
      const [{ n: created }] = await customers().where('u.created_at', '>=', range.start).where('u.created_at', '<', range.end).count({ n: '*' });
      const [{ n: total }] = await customers().whereNot('u.status', 'anonymised').count({ n: '*' });
      const [{ n: active }] = await db('orders').where('created_at', '>=', range.start).where('created_at', '<', range.end)
        .whereIn('status', NOT_DROPPED).countDistinct({ n: 'user_id' });
      return { ...meta(range), newCustomers: n(created), activeCustomers: n(active), totalCustomers: n(total) };
    },

    async loyalty(query) {
      const range = toRange(query);
      const ledger = await db('points_transactions').where('created_at', '>=', range.start).where('created_at', '<', range.end)
        .groupBy('type').select('type').sum({ points: 'points' });
      const sum = (type) => n(ledger.find((row) => row.type === type)?.points);

      const created = await db('reward_redemptions').where('created_at', '>=', range.start).where('created_at', '<', range.end)
        .groupBy('reward_id', 'status').select('reward_id', 'status').count({ n: '*' });
      const redeemed = await db('reward_redemptions').where('status', 'redeemed').where('redeemed_at', '>=', range.start).where('redeemed_at', '<', range.end)
        .groupBy('reward_id').select('reward_id').count({ n: '*' }).sum({ points: 'points' });
      const rewards = await db('rewards').orderBy('id');
      const rows = rewards.map((reward) => {
        const made = (status) => n(created.find((row) => row.reward_id === reward.id && row.status === status)?.n);
        const done = redeemed.find((row) => row.reward_id === reward.id);
        return {
          rewardId: reward.id, name: reward.name, requiredPoints: reward.required_points,
          requested: ['active', 'redeemed', 'expired', 'cancelled'].reduce((total, status) => total + made(status), 0),
          expired: made('expired'), cancelled: made('cancelled'), stillActive: made('active'),
          redeemed: n(done?.n), pointsRedeemed: n(done?.points),
        };
      });
      return {
        ...meta(range),
        pointsEarned: sum('earn'),
        // Redeem rows are stored as negatives; shown as a positive count of points spent.
        pointsRedeemed: Math.abs(sum('redeem')),
        pointsAdjusted: sum('adjust'),
        rewards: rows,
      };
    },

    async promotions(query) {
      const range = toRange(query);
      const rows = await db('promotions as p')
        .leftJoin(
          completedIn(range).join('promotion_usages as u', 'u.order_id', 'o.id')
            .select('u.promotion_id', 'o.id as order_id', 'o.user_id', 'o.subtotal_centavos', 'o.discount_centavos', 'o.total_centavos').as('x'),
          'x.promotion_id', 'p.id',
        )
        .groupBy('p.id', 'p.title')
        .select('p.id', 'p.title')
        .select(db.raw('COUNT(x.order_id) AS orders_count'), db.raw('COUNT(DISTINCT x.user_id) AS customers'))
        .select(db.raw('COALESCE(SUM(x.subtotal_centavos), 0) AS gross'), db.raw('COALESCE(SUM(x.discount_centavos), 0) AS discount'), db.raw('COALESCE(SUM(x.total_centavos), 0) AS net'))
        .orderByRaw('orders_count DESC, p.id DESC');
      return {
        ...meta(range),
        promotions: rows.map((row) => ({
          promotionId: row.id, title: row.title, completedOrders: n(row.orders_count), uniqueCustomers: n(row.customers),
          grossSalesCentavos: n(row.gross), discountCentavos: n(row.discount), netRevenueCentavos: n(row.net),
        })),
      };
    },
  };
}
