import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import * as repo from './options.repository.js';

const toChoice = (row) => ({
  id: row.id,
  name: row.name,
  priceDeltaCentavos: row.price_delta_centavos,
  isAvailable: Boolean(row.is_available),
  sortOrder: row.sort_order,
});

const toOptionGroup = (row, choices) => ({
  id: row.id,
  name: row.name,
  selectionType: row.selection_type,
  isRequired: Boolean(row.is_required),
  minSelect: row.min_select,
  maxSelect: row.max_select,
  choices: choices.map(toChoice),
});

async function withChoices(db, groups) {
  if (groups.length === 0) return [];
  const choices = await repo.listChoices(db, groups.map((group) => group.id));
  return groups.map((group) => toOptionGroup(group, choices.filter((c) => c.option_group_id === group.id)));
}

// Used by the product endpoints to show a product's options.
export async function loadProductOptionGroups(db, productId) {
  return withChoices(db, await repo.groupsForProduct(db, productId));
}

const invalid = (path, message) => new AppError(400, 'VALIDATION_ERROR', 'The request is invalid.', [
  { location: 'body', path, message },
]);

// Turns the owner's input into the stored columns, or explains what does not fit.
// single: pick one; required means exactly one. multiple: min and max count are configurable.
function resolveSelection({ selectionType, isRequired, minSelect, maxSelect }) {
  if (selectionType === 'single') {
    if (minSelect !== undefined) throw invalid('minSelect', 'A single-choice group has no minimum setting.');
    if (maxSelect !== undefined) throw invalid('maxSelect', 'A single-choice group has no maximum setting.');
    return { is_required: isRequired, min_select: isRequired ? 1 : 0, max_select: 1 };
  }

  const min = minSelect ?? (isRequired ? 1 : 0);
  if (isRequired && min < 1) throw invalid('minSelect', 'A required group needs a minimum of at least 1.');
  if (!isRequired && min > 0) throw invalid('minSelect', 'Mark the group as required to set a minimum above 0.');
  const max = maxSelect ?? null;
  if (max !== null && max < Math.max(1, min)) throw invalid('maxSelect', 'The maximum cannot be below the minimum.');
  return { is_required: isRequired, min_select: min, max_select: max };
}

const notFound = (what, code) => new AppError(404, code, `${what} not found.`);

function mapDuplicate(code, message) {
  return (error) => {
    if (error.code === 'ER_DUP_ENTRY') throw new AppError(409, code, message);
    throw error;
  };
}

export function createOptionsService({ db }) {
  const audit = (trx, actor, action, entityType, id, metadata, client) => recordAudit(trx, {
    actor, action, entityType, entityId: id, metadata, ...client,
  });

  const loadGroup = async (trx, id) => (await withChoices(trx, [await repo.findGroup(trx, id)]))[0];

  return {
    async listGroups() {
      return withChoices(db, await repo.listGroups(db));
    },

    async createGroup(actor, body, client) {
      const { name, selectionType, isRequired = false, minSelect, maxSelect } = body;
      const selection = resolveSelection({ selectionType, isRequired, minSelect, maxSelect });
      return db.transaction(async (trx) => {
        const id = await repo.insertGroup(trx, { name, selection_type: selectionType, ...selection });
        await audit(trx, actor, 'option_group.create', 'option_group', id, { name, selectionType }, client);
        return loadGroup(trx, id);
      }).catch(mapDuplicate('OPTION_GROUP_NAME_TAKEN', 'An option group with this name already exists.'));
    },

    async updateGroup(actor, id, changes, client) {
      return db.transaction(async (trx) => {
        const current = await repo.findGroup(trx, id, { forUpdate: true });
        if (!current) throw notFound('Option group', 'OPTION_GROUP_NOT_FOUND');

        // A multiple group keeps its stored min and max unless the change touches how it is picked.
        // A single group derives them, so only what the request itself sends is checked.
        const typeChanged = changes.selectionType !== undefined;
        const touchesRule = typeChanged || changes.isRequired !== undefined;
        const selectionType = changes.selectionType ?? current.selection_type;
        const keep = selectionType === 'multiple';
        const selection = resolveSelection({
          selectionType,
          isRequired: changes.isRequired ?? Boolean(current.is_required),
          minSelect: changes.minSelect ?? (keep && !touchesRule ? current.min_select : undefined),
          maxSelect: changes.maxSelect !== undefined ? changes.maxSelect : (keep && !typeChanged ? current.max_select : undefined),
        });

        const fields = {
          ...(changes.name !== undefined ? { name: changes.name } : {}),
          ...(typeChanged ? { selection_type: changes.selectionType } : {}),
          ...selection,
        };
        await repo.updateGroup(trx, id, fields);
        await audit(trx, actor, 'option_group.update', 'option_group', id, { fields: Object.keys(changes) }, client);
        return loadGroup(trx, id);
      }).catch(mapDuplicate('OPTION_GROUP_NAME_TAKEN', 'An option group with this name already exists.'));
    },

    async createChoice(actor, groupId, body, client) {
      return db.transaction(async (trx) => {
        if (!(await repo.findGroup(trx, groupId, { forUpdate: true }))) throw notFound('Option group', 'OPTION_GROUP_NOT_FOUND');
        const id = await repo.insertChoice(trx, {
          option_group_id: groupId,
          name: body.name,
          price_delta_centavos: body.priceDeltaCentavos ?? 0,
          is_available: body.isAvailable ?? true,
          sort_order: body.sortOrder ?? await repo.nextChoiceSortOrder(trx, groupId),
        });
        await audit(trx, actor, 'option_choice.create', 'option_choice', id, {
          groupId, name: body.name, priceDeltaCentavos: body.priceDeltaCentavos ?? 0,
        }, client);
        return toChoice(await repo.findChoice(trx, id));
      }).catch(mapDuplicate('CHOICE_NAME_TAKEN', 'This option group already has a choice with this name.'));
    },

    async updateChoice(actor, id, changes, client) {
      return db.transaction(async (trx) => {
        const current = await repo.findChoice(trx, id, { forUpdate: true });
        if (!current) throw notFound('Choice', 'CHOICE_NOT_FOUND');
        const fields = {
          ...(changes.name !== undefined ? { name: changes.name } : {}),
          ...(changes.priceDeltaCentavos !== undefined ? { price_delta_centavos: changes.priceDeltaCentavos } : {}),
          ...(changes.isAvailable !== undefined ? { is_available: changes.isAvailable } : {}),
          ...(changes.sortOrder !== undefined ? { sort_order: changes.sortOrder } : {}),
        };
        await repo.updateChoice(trx, id, fields);
        await audit(trx, actor, 'option_choice.update', 'option_choice', id, {
          fields: Object.keys(fields),
          ...(changes.priceDeltaCentavos !== undefined
            ? { priceDeltaCentavos: { from: current.price_delta_centavos, to: changes.priceDeltaCentavos } } : {}),
          ...(changes.isAvailable !== undefined ? { isAvailable: changes.isAvailable } : {}),
        }, client);
        return toChoice(await repo.findChoice(trx, id));
      }).catch(mapDuplicate('CHOICE_NAME_TAKEN', 'This option group already has a choice with this name.'));
    },

    async assertGroupsExist(trx, ids) {
      if (ids.length === 0) return;
      const found = new Set(await repo.existingGroupIds(trx, ids));
      const missing = ids.filter((id) => !found.has(id));
      if (missing.length > 0) throw invalid('optionGroupIds', `Option group not found: ${missing.join(', ')}.`);
    },

    replaceProductGroups: repo.replaceProductGroups,
  };
}
