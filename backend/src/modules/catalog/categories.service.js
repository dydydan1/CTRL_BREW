import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import * as repo from './categories.repository.js';

const toMenuCategory = (row) => ({ id: row.id, name: row.name, sortOrder: row.sort_order });

const toCategory = (row) => ({
  ...toMenuCategory(row),
  isActive: Boolean(row.is_active),
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const nameTaken = () => new AppError(409, 'CATEGORY_NAME_TAKEN', 'A category with this name already exists.');

// The unique key decides when two requests use the same name at once.
function mapDuplicate(error) {
  if (error.code === 'ER_DUP_ENTRY') throw nameTaken();
  throw error;
}

export function createCategoriesService({ db }) {
  return {
    async listMenu() {
      return (await repo.listActive(db)).map(toMenuCategory);
    },

    async listAll() {
      return (await repo.listAll(db)).map(toCategory);
    },

    async create(actor, { name, sortOrder, isActive = true }, client) {
      return db.transaction(async (trx) => {
        const id = await repo.insert(trx, {
          name, sort_order: sortOrder ?? await repo.nextSortOrder(trx), is_active: isActive,
        });
        await recordAudit(trx, {
          actor, action: 'category.create', entityType: 'category', entityId: id, metadata: { name }, ...client,
        });
        return toCategory(await repo.findById(trx, id));
      }).catch(mapDuplicate);
    },

    async update(actor, id, { name, sortOrder, isActive }, client) {
      return db.transaction(async (trx) => {
        if (!(await repo.findById(trx, id, { forUpdate: true }))) {
          throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
        }
        const fields = {
          ...(name !== undefined ? { name } : {}),
          ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}),
          ...(isActive !== undefined ? { is_active: isActive } : {}),
        };
        await repo.update(trx, id, fields);
        await recordAudit(trx, {
          actor, action: 'category.update', entityType: 'category', entityId: id,
          metadata: { fields: Object.keys(fields), ...(isActive !== undefined ? { isActive } : {}) }, ...client,
        });
        return toCategory(await repo.findById(trx, id));
      }).catch(mapDuplicate);
    },
  };
}
