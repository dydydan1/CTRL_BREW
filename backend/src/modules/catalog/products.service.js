import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import * as categories from './categories.repository.js';
import * as repo from './products.repository.js';
import { createOptionsService, loadProductOptionGroups } from './options.service.js';

const toMenuProduct = (row) => ({
  id: row.id,
  categoryId: row.category_id,
  categoryName: row.category_name,
  name: row.name,
  description: row.description,
  imageUrl: row.image_url,
  basePriceCentavos: row.base_price_centavos,
  isAvailable: Boolean(row.is_available),
});

const toProduct = (row) => ({
  ...toMenuProduct(row),
  isArchived: row.archived_at != null,
  archivedAt: row.archived_at?.toISOString() ?? null,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const notFound = () => new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
const nameTaken = () => new AppError(409, 'PRODUCT_NAME_TAKEN', 'This category already has a product with this name.');

async function requireCategory(trx, categoryId) {
  if (!(await categories.findById(trx, categoryId))) {
    throw new AppError(400, 'VALIDATION_ERROR', 'The request is invalid.', [
      { location: 'body', path: 'categoryId', message: 'Category not found.' },
    ]);
  }
}

async function requireFreeName(trx, { categoryId, name, exceptId }) {
  if (await repo.nameInUse(trx, { categoryId, name, exceptId })) throw nameTaken();
}

export function createProductsService({ db }) {
  const options = createOptionsService({ db });
  const audit = (trx, actor, action, id, metadata, client) => recordAudit(trx, {
    actor, action, entityType: 'product', entityId: id, metadata, ...client,
  });

  return {
    async listMenu(filter) {
      return (await repo.listVisible(db, filter)).map(toMenuProduct);
    },

    async getMenuProduct(id) {
      const row = await repo.findVisible(db, id);
      if (!row) throw notFound();
      return { ...toMenuProduct(row), optionGroups: await loadProductOptionGroups(db, id) };
    },

    async getDetail(id) {
      const row = await repo.findDetailed(db, id);
      if (!row) throw notFound();
      return { ...toProduct(row), optionGroups: await loadProductOptionGroups(db, id) };
    },

    // Replaces the product's option groups; the order of the ids is the order customers see.
    async setOptionGroups(actor, id, { optionGroupIds }, client) {
      return db.transaction(async (trx) => {
        const current = await repo.findForUpdate(trx, id);
        if (!current) throw notFound();
        if (current.archived_at) throw new AppError(409, 'PRODUCT_ARCHIVED', 'Restore this product before changing it.');

        await options.assertGroupsExist(trx, optionGroupIds);
        await options.replaceProductGroups(trx, id, optionGroupIds);
        await audit(trx, actor, 'product.option_groups_set', id, { optionGroupIds }, client);
        return { ...toProduct(await repo.findDetailed(trx, id)), optionGroups: await loadProductOptionGroups(trx, id) };
      });
    },

    async listAll(filter) {
      return (await repo.listAll(db, { includeArchived: false, ...filter })).map(toProduct);
    },

    async create(actor, body, client) {
      return db.transaction(async (trx) => {
        await requireCategory(trx, body.categoryId);
        await requireFreeName(trx, body);
        const id = await repo.insert(trx, {
          category_id: body.categoryId,
          name: body.name,
          description: body.description ?? null,
          image_url: body.imageUrl ?? null,
          base_price_centavos: body.basePriceCentavos,
          is_available: body.isAvailable ?? true,
        });
        await audit(trx, actor, 'product.create', id, { name: body.name, basePriceCentavos: body.basePriceCentavos }, client);
        return toProduct(await repo.findDetailed(trx, id));
      });
    },

    async update(actor, id, changes, client) {
      return db.transaction(async (trx) => {
        const current = await repo.findForUpdate(trx, id);
        if (!current) throw notFound();
        if (current.archived_at) throw new AppError(409, 'PRODUCT_ARCHIVED', 'Restore this product before changing it.');

        if (changes.categoryId !== undefined) await requireCategory(trx, changes.categoryId);
        const categoryId = changes.categoryId ?? current.category_id;
        const name = changes.name ?? current.name;
        if (categoryId !== current.category_id || name !== current.name) {
          await requireFreeName(trx, { categoryId, name, exceptId: id });
        }

        const fields = {
          ...(changes.categoryId !== undefined ? { category_id: changes.categoryId } : {}),
          ...(changes.name !== undefined ? { name: changes.name } : {}),
          ...(changes.description !== undefined ? { description: changes.description } : {}),
          ...(changes.imageUrl !== undefined ? { image_url: changes.imageUrl } : {}),
          ...(changes.basePriceCentavos !== undefined ? { base_price_centavos: changes.basePriceCentavos } : {}),
          ...(changes.isAvailable !== undefined ? { is_available: changes.isAvailable } : {}),
        };
        await repo.update(trx, id, fields);
        await audit(trx, actor, 'product.update', id, {
          fields: Object.keys(fields),
          ...(changes.basePriceCentavos !== undefined
            ? { basePriceCentavos: { from: current.base_price_centavos, to: changes.basePriceCentavos } } : {}),
          ...(changes.isAvailable !== undefined ? { isAvailable: changes.isAvailable } : {}),
        }, client);
        return toProduct(await repo.findDetailed(trx, id));
      });
    },

    // Archiving hides the product everywhere but keeps it for old orders. Repeating it changes nothing.
    async archive(actor, id, client) {
      return db.transaction(async (trx) => {
        const current = await repo.findForUpdate(trx, id);
        if (!current) throw notFound();
        if (!current.archived_at) {
          await repo.update(trx, id, { archived_at: new Date() });
          await audit(trx, actor, 'product.archive', id, undefined, client);
        }
        return toProduct(await repo.findDetailed(trx, id));
      });
    },

    async restore(actor, id, client) {
      return db.transaction(async (trx) => {
        const current = await repo.findForUpdate(trx, id);
        if (!current) throw notFound();
        if (current.archived_at) {
          await requireFreeName(trx, { categoryId: current.category_id, name: current.name, exceptId: id });
          await repo.update(trx, id, { archived_at: null });
          await audit(trx, actor, 'product.restore', id, undefined, client);
        }
        return toProduct(await repo.findDetailed(trx, id));
      });
    },
  };
}
