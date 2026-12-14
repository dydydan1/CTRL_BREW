import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';

// Only the first name is public. Anonymised accounts show as "Customer".
const publicName = (row) => (row.user_status === 'anonymised' ? 'Customer' : row.full_name.split(' ')[0]);

const toPublic = (row) => ({
  id: row.id,
  rating: row.rating,
  comment: row.comment,
  productId: row.product_id,
  reviewer: publicName(row),
  createdAt: row.created_at.toISOString(),
});
const toOwn = (row) => ({
  id: row.id,
  orderId: row.order_id,
  productId: row.product_id,
  productName: row.product_name ?? null,
  rating: row.rating,
  comment: row.comment,
  status: row.status,
  moderationNote: row.status === 'rejected' ? row.moderation_note : null,
  createdAt: row.created_at.toISOString(),
});
const toAdmin = (row) => ({
  ...toOwn(row),
  moderationNote: row.moderation_note,
  moderatedAt: row.moderated_at ? row.moderated_at.toISOString() : null,
  customer: { id: row.user_id, fullName: row.full_name },
});

export function createReviewsService({ db }) {
  const joined = (conn = db) => conn('reviews as r').join('users as u', 'u.id', 'r.user_id')
    .leftJoin('products as p', 'p.id', 'r.product_id')
    .select('r.*', 'u.full_name', 'u.status as user_status', 'p.name as product_name');

  async function summary(where) {
    const [row] = await db('reviews').where({ status: 'approved' }).where(where).select(db.raw('COUNT(*) AS n'), db.raw('AVG(rating) AS avg'));
    return { count: Number(row.n), average: row.n > 0 ? Math.round(Number(row.avg) * 10) / 10 : null };
  }

  async function pageOf(query, { limit, offset }, map) {
    const [{ n }] = await query.clone().clearSelect().count({ n: '*' });
    const rows = await query.orderBy('r.id', 'desc').limit(limit).offset(offset);
    return { items: rows.map(map), total: Number(n) };
  }

  return {
    async create(user, { orderId, productId, rating, comment }) {
      const order = await db('orders').where({ id: orderId, user_id: user.id }).first('id', 'status');
      if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (order.status !== 'completed') throw new AppError(409, 'ORDER_NOT_COMPLETED', 'You can review an order after it is completed.');
      if (productId) {
        const line = await db('order_items').where({ order_id: orderId, product_id: productId }).first('id');
        if (!line) throw new AppError(422, 'PRODUCT_NOT_IN_ORDER', 'That product is not in this order.');
      }
      let id;
      try {
        [id] = await db('reviews').insert({
          user_id: user.id, order_id: orderId, product_id: productId ?? null, target_key: productId ?? 0, rating, comment: comment ?? null,
        });
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError(409, 'ALREADY_REVIEWED', 'You already reviewed this for this order.');
        throw error;
      }
      return toOwn(await joined().where('r.id', id).first());
    },

    async mine(user, paging) {
      return pageOf(joined().where('r.user_id', user.id), paging, toOwn);
    },

    async listForProduct(productId, paging) {
      const query = joined().where({ 'r.status': 'approved', 'r.product_id': productId });
      return { ...(await pageOf(query, paging, toPublic)), summary: await summary({ product_id: productId }) };
    },

    async listExperience(paging) {
      const query = joined().where({ 'r.status': 'approved' }).whereNull('r.product_id');
      return { ...(await pageOf(query, paging, toPublic)), summary: await summary((q) => q.whereNull('product_id')) };
    },

    async listAdmin({ status, productId, limit, offset }) {
      const query = joined();
      if (status) query.where('r.status', status);
      if (productId) query.where('r.product_id', productId);
      return pageOf(query, { limit, offset }, toAdmin);
    },

    // Only a pending review can be decided; the WHERE settles two owners acting at once.
    async moderate(actor, id, status, { note }, client) {
      if (status === 'rejected' && !note) throw new AppError(422, 'NOTE_REQUIRED', 'Say why the review is rejected.');
      await db.transaction(async (trx) => {
        const changed = await trx('reviews').where({ id, status: 'pending' }).update({
          status, moderated_by: actor.id, moderated_at: trx.fn.now(3), moderation_note: note ?? null,
        });
        if (!changed) {
          const exists = await trx('reviews').where({ id }).first('id');
          if (!exists) throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found.');
          throw new AppError(409, 'REVIEW_ALREADY_DECIDED', 'This review was already approved or rejected.');
        }
        await recordAudit(trx, {
          actor, action: `review.${status === 'approved' ? 'approve' : 'reject'}`, entityType: 'review', entityId: id, metadata: {}, ...client,
        });
      });
      return toAdmin(await joined().where('r.id', id).first());
    },
  };
}
