import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import * as options from './options.repository.js';
import * as products from './products.repository.js';

export function createAvailabilityService({ db }) {
  // Records the change only when the value really changes, so repeating a request adds no noise.
  async function recordChange(trx, actor, action, entityType, id, isAvailable, client) {
    await recordAudit(trx, { actor, action, entityType, entityId: id, metadata: { isAvailable }, ...client });
  }

  return {
    // One list for the staff screen: every active product and every choice with its switch.
    async list() {
      const [productRows, choiceRows] = await Promise.all([
        products.listAll(db, { includeArchived: false }),
        options.listAllChoices(db),
      ]);
      return {
        products: productRows.map((row) => ({
          id: row.id, name: row.name, categoryId: row.category_id, categoryName: row.category_name, isAvailable: Boolean(row.is_available),
        })),
        optionChoices: choiceRows.map((row) => ({
          id: row.id, name: row.name, optionGroupId: row.group_id, optionGroupName: row.group_name, isAvailable: Boolean(row.is_available),
        })),
      };
    },

    async setProduct(actor, id, isAvailable, client) {
      return db.transaction(async (trx) => {
        const current = await products.findForUpdate(trx, id);
        if (!current) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
        if (current.archived_at) throw new AppError(409, 'PRODUCT_ARCHIVED', 'This product is archived.');
        if (Boolean(current.is_available) !== isAvailable) {
          await products.update(trx, id, { is_available: isAvailable });
          await recordChange(trx, actor, 'product.availability_set', 'product', id, isAvailable, client);
        }
        return { id, name: current.name, isAvailable };
      });
    },

    async setChoice(actor, id, isAvailable, client) {
      return db.transaction(async (trx) => {
        const current = await options.findChoice(trx, id, { forUpdate: true });
        if (!current) throw new AppError(404, 'CHOICE_NOT_FOUND', 'Choice not found.');
        if (Boolean(current.is_available) !== isAvailable) {
          await options.updateChoice(trx, id, { is_available: isAvailable });
          await recordChange(trx, actor, 'option_choice.availability_set', 'option_choice', id, isAvailable, client);
        }
        return { id, name: current.name, isAvailable };
      });
    },
  };
}
