const columns = [
  'p.id', 'p.category_id', 'c.name as category_name', 'p.name', 'p.description', 'p.image_url',
  'p.base_price_centavos', 'p.is_available', 'p.archived_at', 'p.created_at', 'p.updated_at',
];
const menuOrder = [{ column: 'c.sort_order' }, { column: 'c.id' }, { column: 'p.name' }, { column: 'p.id' }];

const joined = (db) => db('products as p').join('categories as c', 'c.id', 'p.category_id');

// What customers may see: not archived, in an active category.
const visible = (db) => joined(db).whereNull('p.archived_at').where('c.is_active', true);

export function listVisible(db, { categoryId }) {
  const query = visible(db).orderBy(menuOrder).select(columns);
  return categoryId ? query.where('p.category_id', categoryId) : query;
}

export const findVisible = (db, id) => visible(db).where('p.id', id).first(columns);

export function listAll(db, { categoryId, includeArchived }) {
  const query = joined(db).orderBy(menuOrder).select(columns);
  if (categoryId) query.where('p.category_id', categoryId);
  return includeArchived ? query : query.whereNull('p.archived_at');
}

export const findDetailed = (db, id) => joined(db).where('p.id', id).first(columns);

export function findForUpdate(trx, id) {
  return trx('products').where({ id }).first().forUpdate();
}

export function nameInUse(trx, { categoryId, name, exceptId }) {
  const query = trx('products').where({ category_id: categoryId, name }).whereNull('archived_at').first('id');
  return exceptId ? query.whereNot({ id: exceptId }) : query;
}

export async function insert(trx, row) {
  const [id] = await trx('products').insert(row);
  return id;
}

export const update = (trx, id, fields) => trx('products').where({ id }).update(fields);
