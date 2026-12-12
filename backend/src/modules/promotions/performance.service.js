import { AppError } from '../../utils/AppError.js';

// Cancelled and rejected orders never happened, so they are counted apart and left out of the money.
const COUNTED = ['pending', 'confirmed', 'preparing', 'ready_for_pickup', 'completed'];

const toRow = (row) => ({
  promotionId: row.id,
  title: row.title,
  ordersCount: Number(row.orders_count),
  uniqueCustomers: Number(row.unique_customers),
  cancelledOrRejectedCount: Number(row.dropped_count),
  grossSalesCentavos: Number(row.gross),
  discountCentavos: Number(row.discount),
  netRevenueCentavos: Number(row.net),
});

export function createPromotionPerformanceService({ db }) {
  const query = () => db('promotions as p')
    .leftJoin('promotion_usages as u', 'u.promotion_id', 'p.id')
    .leftJoin('orders as o', 'o.id', 'u.order_id')
    .groupBy('p.id', 'p.title')
    .select('p.id', 'p.title')
    .select(db.raw('COUNT(DISTINCT CASE WHEN o.status IN (?) THEN o.id END) AS orders_count', [COUNTED]))
    .select(db.raw('COUNT(DISTINCT CASE WHEN o.status IN (?) THEN u.user_id END) AS unique_customers', [COUNTED]))
    .select(db.raw('COUNT(DISTINCT CASE WHEN o.status IN (?) THEN o.id END) AS dropped_count', [['cancelled', 'rejected']]))
    .select(db.raw('COALESCE(SUM(CASE WHEN o.status IN (?) THEN o.subtotal_centavos END), 0) AS gross', [COUNTED]))
    .select(db.raw('COALESCE(SUM(CASE WHEN o.status IN (?) THEN o.discount_centavos END), 0) AS discount', [COUNTED]))
    .select(db.raw('COALESCE(SUM(CASE WHEN o.status IN (?) THEN o.total_centavos END), 0) AS net', [COUNTED]));

  return {
    async list() {
      return (await query().orderBy('p.id', 'desc')).map(toRow);
    },
    async get(id) {
      const row = await query().where('p.id', id).first();
      if (!row) throw new AppError(404, 'PROMOTION_NOT_FOUND', 'Promotion not found.');
      return toRow(row);
    },
  };
}
