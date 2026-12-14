import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';

const toPublic = (row) => ({ id: row.id, question: row.question, answer: row.answer, sortOrder: row.sort_order });
const toFaq = (row) => ({
  ...toPublic(row),
  isPublished: Boolean(row.is_published),
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});
const order = (query) => query.orderBy([{ column: 'sort_order' }, { column: 'id' }]);

export function createFaqsService({ db }) {
  async function mustFind(conn, id, forUpdate = false) {
    const query = conn('faqs').where({ id });
    const row = await (forUpdate ? query.forUpdate() : query).first();
    if (!row) throw new AppError(404, 'FAQ_NOT_FOUND', 'FAQ not found.');
    return row;
  }

  return {
    async listPublic() {
      return (await order(db('faqs').where({ is_published: true }))).map(toPublic);
    },

    async listAll() {
      return (await order(db('faqs'))).map(toFaq);
    },

    async create(actor, { question, answer, sortOrder, isPublished = true }, client) {
      return db.transaction(async (trx) => {
        let position = sortOrder;
        if (position === undefined) {
          const [{ top }] = await trx('faqs').max({ top: 'sort_order' });
          position = top === null ? 0 : top + 1;
        }
        const [id] = await trx('faqs').insert({ question, answer, sort_order: position, is_published: isPublished });
        await recordAudit(trx, { actor, action: 'faq.create', entityType: 'faq', entityId: id, metadata: {}, ...client });
        return toFaq(await mustFind(trx, id));
      });
    },

    async update(actor, id, { question, answer, sortOrder, isPublished }, client) {
      return db.transaction(async (trx) => {
        await mustFind(trx, id, true);
        const fields = {
          ...(question !== undefined ? { question } : {}),
          ...(answer !== undefined ? { answer } : {}),
          ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}),
          ...(isPublished !== undefined ? { is_published: isPublished } : {}),
        };
        await trx('faqs').where({ id }).update(fields);
        await recordAudit(trx, { actor, action: 'faq.update', entityType: 'faq', entityId: id, metadata: { fields: Object.keys(fields) }, ...client });
        return toFaq(await mustFind(trx, id));
      });
    },

    async remove(actor, id, client) {
      await db.transaction(async (trx) => {
        await mustFind(trx, id, true);
        await trx('faqs').where({ id }).del();
        await recordAudit(trx, { actor, action: 'faq.delete', entityType: 'faq', entityId: id, metadata: {}, ...client });
      });
      return { deleted: true };
    },
  };
}
