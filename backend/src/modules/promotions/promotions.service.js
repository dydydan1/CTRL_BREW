import { AppError } from '../../utils/AppError.js';
import { isInsideGeofence } from '../../utils/geo.js';
import { recordAudit } from '../audit/audit.service.js';
import { createSettingsService } from '../settings/settings.service.js';
import { createDiscountService } from './discount.service.js';

const SOON_SECONDS = 24 * 60 * 60;

// paused wins over the schedule: a paused campaign stays paused even inside its dates.
export function promotionStatus(row, now = new Date()) {
  if (!row.is_active) return 'paused';
  if (now < row.starts_at) return 'scheduled';
  if (now >= row.ends_at) return 'expired';
  return 'active';
}

const base = (row, now) => ({
  id: row.id,
  title: row.title,
  description: row.description,
  imageUrl: row.image_url,
  offerType: row.offer_type,
  percentOff: row.percent_off,
  amountOffCentavos: row.amount_off_centavos,
  freeProductId: row.free_product_id,
  redemptionMethod: row.redemption_method,
  minPurchaseCentavos: row.min_purchase_centavos,
  audience: row.audience,
  loyalMinOrders: row.loyal_min_orders,
  visibility: row.visibility,
  startsAt: row.starts_at.toISOString(),
  endsAt: row.ends_at.toISOString(),
  status: promotionStatus(row, now),
});

const toAdmin = (row, now) => ({
  ...base(row, now), code: row.code, isActive: Boolean(row.is_active),
  createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
});

// Customers never see the code itself, only that one is needed. Countdown appears in the last 24 hours.
const toPublic = (row, now) => {
  const secondsRemaining = Math.max(0, Math.floor((row.ends_at - now) / 1000));
  return { ...base(row, now), requiresCode: row.redemption_method === 'code', secondsRemaining, endingSoon: secondsRemaining <= SOON_SECONDS };
};

const bad = (message) => new AppError(422, 'INVALID_PROMOTION', message);

// Checks the finished promotion, so create and update follow the same rules.
async function checkRules(db, p) {
  if (p.ends_at <= p.starts_at) throw bad('The end must be after the start.');
  const needs = { percentage: 'percent_off', fixed_amount: 'amount_off_centavos', free_item: 'free_product_id' }[p.offer_type];
  for (const column of ['percent_off', 'amount_off_centavos', 'free_product_id']) {
    if (column === needs && p[column] == null) throw bad('This offer type needs its discount value.');
    if (column !== needs && p[column] != null) throw bad('Only send the value that matches the offer type.');
  }
  if (p.free_product_id != null && !(await db('products').where({ id: p.free_product_id }).first('id'))) {
    throw bad('The free item is not a product.');
  }
  if (p.redemption_method === 'code' && !p.code) throw bad('A promo code is needed for this redemption method.');
  if (p.redemption_method === 'automatic' && p.code) throw bad('Automatic promotions have no code.');
  if (p.audience === 'loyal' && p.loyal_min_orders == null) throw bad('Loyal promotions need the number of completed orders.');
  if (p.audience !== 'loyal' && p.loyal_min_orders != null) throw bad('The completed-order count is only for loyal promotions.');
}

const mapDuplicate = (error) => {
  if (error.code === 'ER_DUP_ENTRY') throw new AppError(409, 'PROMO_CODE_TAKEN', 'This promo code is already used.');
  throw error;
};

const columnsOf = (body) => ({
  ...(body.title !== undefined ? { title: body.title } : {}),
  ...(body.description !== undefined ? { description: body.description } : {}),
  ...(body.imageUrl !== undefined ? { image_url: body.imageUrl } : {}),
  ...(body.offerType !== undefined ? { offer_type: body.offerType } : {}),
  ...(body.percentOff !== undefined ? { percent_off: body.percentOff } : {}),
  ...(body.amountOffCentavos !== undefined ? { amount_off_centavos: body.amountOffCentavos } : {}),
  ...(body.freeProductId !== undefined ? { free_product_id: body.freeProductId } : {}),
  ...(body.redemptionMethod !== undefined ? { redemption_method: body.redemptionMethod } : {}),
  ...(body.code !== undefined ? { code: body.code ? body.code.toUpperCase() : null } : {}),
  ...(body.minPurchaseCentavos !== undefined ? { min_purchase_centavos: body.minPurchaseCentavos } : {}),
  ...(body.audience !== undefined ? { audience: body.audience } : {}),
  ...(body.loyalMinOrders !== undefined ? { loyal_min_orders: body.loyalMinOrders } : {}),
  ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
  ...(body.startsAt !== undefined ? { starts_at: new Date(body.startsAt) } : {}),
  ...(body.endsAt !== undefined ? { ends_at: new Date(body.endsAt) } : {}),
  ...(body.isActive !== undefined ? { is_active: body.isActive } : {}),
});

export function createPromotionsService({ db }) {
  const audit = (trx, actor, action, id, metadata, client) => recordAudit(trx, {
    actor, action, entityType: 'promotion', entityId: id, metadata, ...client,
  });

  return {
    // Public: running general promotions, soonest to end first. Nearby offers wait for the geofence phase.
    async listPublic(now = new Date()) {
      const rows = await db('promotions')
        .where({ is_active: true, visibility: 'general' }).andWhere('starts_at', '<=', now).andWhere('ends_at', '>', now)
        .orderBy('ends_at');
      return rows.map((row) => toPublic(row, now));
    },

    // Nearby-only offers for a customer standing inside the geofence. The position is checked and forgotten, never saved.
    // Only offers this customer's audience can use are shown, so nothing is shown that they could not redeem.
    async listNearby(userId, point, now = new Date()) {
      const { location } = await createSettingsService({ db }).read();
      if (!isInsideGeofence(location, point)) return { isNearby: false, promotions: [] };
      const rows = await db('promotions')
        .where({ is_active: true, visibility: 'nearby' }).andWhere('starts_at', '<=', now).andWhere('ends_at', '>', now)
        .orderBy('ends_at');
      const discounts = createDiscountService({ db });
      const allowed = [];
      for (const row of rows) if (await discounts.audienceAllows(row, userId)) allowed.push(row);
      return { isNearby: true, promotions: allowed.map((row) => toPublic(row, now)) };
    },

    async listAll(now = new Date()) {
      return (await db('promotions').orderBy('id', 'desc')).map((row) => toAdmin(row, now));
    },

    async get(id, now = new Date()) {
      const row = await db('promotions').where({ id }).first();
      if (!row) throw new AppError(404, 'PROMOTION_NOT_FOUND', 'Promotion not found.');
      return toAdmin(row, now);
    },

    async create(actor, body, client) {
      return db.transaction(async (trx) => {
        const row = {
          description: null, image_url: null, percent_off: null, amount_off_centavos: null, free_product_id: null, code: null,
          min_purchase_centavos: 0, audience: 'all', loyal_min_orders: null, visibility: 'general', is_active: true,
          ...columnsOf(body),
        };
        await checkRules(trx, row);
        const [id] = await trx('promotions').insert(row);
        await audit(trx, actor, 'promotion.create', id, { title: row.title, offerType: row.offer_type, code: row.code }, client);
        return toAdmin(await trx('promotions').where({ id }).first(), new Date());
      }).catch(mapDuplicate);
    },

    async update(actor, id, body, client) {
      return db.transaction(async (trx) => {
        const current = await trx('promotions').where({ id }).forUpdate().first();
        if (!current) throw new AppError(404, 'PROMOTION_NOT_FOUND', 'Promotion not found.');
        const fields = columnsOf(body);
        // Changing the offer type clears the old value unless the new one is sent too.
        if (fields.offer_type && fields.offer_type !== current.offer_type) {
          for (const column of ['percent_off', 'amount_off_centavos', 'free_product_id']) if (!(column in fields)) fields[column] = null;
        }
        await checkRules(trx, { ...current, ...fields });
        await trx('promotions').where({ id }).update(fields);
        await audit(trx, actor, 'promotion.update', id, {
          fields: Object.keys(fields),
          ...(body.isActive !== undefined ? { isActive: { from: Boolean(current.is_active), to: body.isActive } } : {}),
        }, client);
        return toAdmin(await trx('promotions').where({ id }).first(), new Date());
      }).catch(mapDuplicate);
    },
  };
}
