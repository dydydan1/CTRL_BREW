import { AppError } from '../../utils/AppError.js';
import * as products from '../catalog/products.repository.js';

// An order never costs less than PHP 1.00: the payment provider cannot take less.
const MIN_TOTAL_CENTAVOS = 100;
const refuse = (code, message, status = 422) => new AppError(status, code, message);

// Works out the one promotion (if any) that applies to a cart. The app only ever sends a code; the amount is always worked out here.
export function createDiscountService({ db }) {
  async function completedOrders(userId) {
    const [{ n }] = await db('orders').where({ user_id: userId, status: 'completed' }).count({ n: '*' });
    return Number(n);
  }

  function audienceOk(promo, userId, completed) {
    if (promo.audience === 'all') return true;
    if (userId == null) return false;
    if (promo.audience === 'new') return completed === 0;
    if (promo.audience === 'returning') return completed >= 1;
    return completed >= promo.loyal_min_orders;
  }

  // Returns { promotion, discountCentavos, freeItem } or null. Throws only for a code the customer typed.
  async function evaluate(promo, { subtotalCentavos, userId, completed }) {
    if (subtotalCentavos < promo.min_purchase_centavos) return { problem: ['PROMO_MIN_PURCHASE', `Spend at least PHP ${(promo.min_purchase_centavos / 100).toFixed(2)} to use this promotion.`] };
    if (!audienceOk(promo, userId, completed)) return { problem: ['PROMO_NOT_ELIGIBLE', 'This promotion is not available for your account.'] };
    const maxDiscount = Math.max(0, subtotalCentavos - MIN_TOTAL_CENTAVOS);
    if (promo.offer_type === 'percentage') {
      return { promotion: promo, discountCentavos: Math.min(Math.floor((subtotalCentavos * promo.percent_off) / 100), maxDiscount), freeItem: null };
    }
    if (promo.offer_type === 'fixed_amount') {
      return { promotion: promo, discountCentavos: Math.min(promo.amount_off_centavos, maxDiscount), freeItem: null };
    }
    const product = await products.findVisible(db, promo.free_product_id);
    if (!product || !product.is_available) return { problem: ['PROMO_NOT_ELIGIBLE', 'The free item is not available right now.'] };
    return { promotion: promo, discountCentavos: 0, freeItem: product };
  }

  return {
    audienceAllows: async (promo, userId) => audienceOk(promo, userId, userId == null ? 0 : await completedOrders(userId)),

    async apply({ subtotalCentavos, userId = null, code = null, now = new Date(), nearby = false }) {
      // Nearby-only offers count only when the customer's own position is inside the geofence.
      const running = db('promotions').where({ is_active: true }).whereIn('visibility', nearby ? ['general', 'nearby'] : ['general'])
        .andWhere('starts_at', '<=', now).andWhere('ends_at', '>', now);
      const completed = userId == null ? 0 : await completedOrders(userId);
      const context = { subtotalCentavos, userId, completed };

      if (code) {
        if (userId == null) throw refuse('LOGIN_REQUIRED', 'Log in to use a promo code.', 401);
        const promo = await db('promotions').where({ code: code.toUpperCase(), redemption_method: 'code' }).first();
        if (!promo) throw refuse('PROMO_NOT_FOUND', 'This promo code does not exist.');
        if (promo.visibility === 'nearby' && !nearby) throw refuse('PROMO_NOT_NEARBY', 'This promotion is only for customers near the shop.');
        const live = await running.clone().where({ id: promo.id }).first();
        if (!live) throw refuse('PROMO_NOT_ACTIVE', 'This promotion is not running right now.');
        const result = await evaluate(live, context);
        if (result.problem) throw refuse(...result.problem);
        return result;
      }

      // No code: the automatic promotion that saves the most. Free items count at their menu price.
      let best = null;
      for (const promo of await running.clone().where({ redemption_method: 'automatic' }).orderBy('id')) {
        const result = await evaluate(promo, context);
        if (result.problem) continue;
        const value = result.discountCentavos || result.freeItem?.base_price_centavos || 0;
        if (!best || value > best.value) best = { ...result, value };
      }
      return best;
    },
  };
}
