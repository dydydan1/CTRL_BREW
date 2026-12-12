const byOrder = [{ column: 'sort_order' }, { column: 'id' }];

export const listActive = (db) => db('categories').where({ is_active: true }).orderBy(byOrder).select('id', 'name', 'sort_order');

export const listAll = (db) => db('categories').orderBy(byOrder).select();

export function findById(db, id, { forUpdate = false } = {}) {
  const query = db('categories').where({ id }).first();
  return forUpdate ? query.forUpdate() : query;
}

// New categories go to the end of the menu unless the owner picks a position.
export async function nextSortOrder(trx) {
  const row = await trx('categories').max({ max: 'sort_order' }).first();
  return row.max == null ? 0 : row.max + 1;
}

export async function insert(trx, row) {
  const [id] = await trx('categories').insert(row);
  return id;
}

export const update = (trx, id, fields) => trx('categories').where({ id }).update(fields);
