const byName = [{ column: 'name' }, { column: 'id' }];
const byOrder = [{ column: 'sort_order' }, { column: 'id' }];

export const listGroups = (db) => db('option_groups').orderBy(byName).select();

export function findGroup(db, id, { forUpdate = false } = {}) {
  const query = db('option_groups').where({ id }).first();
  return forUpdate ? query.forUpdate() : query;
}

export async function insertGroup(trx, row) {
  const [id] = await trx('option_groups').insert(row);
  return id;
}

export const updateGroup = (trx, id, fields) => trx('option_groups').where({ id }).update(fields);

export const listChoices = (db, groupIds) => db('option_choices').whereIn('option_group_id', groupIds).orderBy(byOrder).select();

export function findChoice(db, id, { forUpdate = false } = {}) {
  const query = db('option_choices').where({ id }).first();
  return forUpdate ? query.forUpdate() : query;
}

export async function nextChoiceSortOrder(trx, groupId) {
  const row = await trx('option_choices').where({ option_group_id: groupId }).max({ max: 'sort_order' }).first();
  return row.max == null ? 0 : row.max + 1;
}

export async function insertChoice(trx, row) {
  const [id] = await trx('option_choices').insert(row);
  return id;
}

export const updateChoice = (trx, id, fields) => trx('option_choices').where({ id }).update(fields);

export function groupsForProduct(db, productId) {
  return db('product_option_groups as pog')
    .join('option_groups as g', 'g.id', 'pog.option_group_id')
    .where('pog.product_id', productId)
    .orderBy([{ column: 'pog.sort_order' }, { column: 'g.id' }])
    .select('g.*');
}

export const existingGroupIds = (trx, ids) => trx('option_groups').whereIn('id', ids).pluck('id');

export async function replaceProductGroups(trx, productId, groupIds) {
  await trx('product_option_groups').where({ product_id: productId }).del();
  if (groupIds.length) {
    await trx('product_option_groups').insert(
      groupIds.map((groupId, index) => ({ product_id: productId, option_group_id: groupId, sort_order: index })),
    );
  }
}

export function listAllChoices(db) {
  return db('option_choices as c')
    .join('option_groups as g', 'g.id', 'c.option_group_id')
    .orderBy([{ column: 'g.name' }, { column: 'g.id' }, { column: 'c.sort_order' }, { column: 'c.id' }])
    .select('c.id', 'c.name', 'c.is_available', 'g.id as group_id', 'g.name as group_name');
}
