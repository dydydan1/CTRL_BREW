export function findUserByEmail(db, email) {
  return db('users').where({ email }).first();
}

export async function findUserIdsByEmailOrMobile(db, { email, mobileNumber }) {
  return db('users')
    .where({ email })
    .orWhere({ mobile_number: mobileNumber })
    .select('id', 'email', 'mobile_number');
}

export async function roleIdByCode(db, code) {
  const role = await db('roles').where({ code }).first('id');
  return role.id;
}

export async function insertUser(trx, user) {
  const [id] = await trx('users').insert(user);
  return id;
}

export function insertCustomerProfile(trx, userId) {
  return trx('customer_profiles').insert({ user_id: userId });
}

export function latestOpenCode(trx, userId, purpose, { forUpdate = false } = {}) {
  const query = trx('verification_codes')
    .where({ user_id: userId, purpose })
    .whereNull('consumed_at')
    .orderBy('id', 'desc')
    .first();
  return forUpdate ? query.forUpdate() : query;
}

// Closes any earlier open codes so only the newest one works.
export function closeOpenCodes(trx, userId, purpose) {
  return trx('verification_codes')
    .where({ user_id: userId, purpose })
    .whereNull('consumed_at')
    .update({ consumed_at: trx.fn.now(3) });
}

export function insertCode(trx, row) {
  return trx('verification_codes').insert(row);
}

const userWithRole = (db) => db('users as u')
  .join('roles as r', 'r.id', 'u.role_id')
  .select('u.*', 'r.code as role');

export function findUserWithRoleByEmail(db, email) {
  return userWithRole(db).where('u.email', email).first();
}

export function findUserWithRoleById(db, id) {
  return userWithRole(db).where('u.id', id).first();
}

export async function insertRefreshToken(trx, row) {
  const [id] = await trx('refresh_tokens').insert(row);
  return id;
}

export function findRefreshTokenForUpdate(trx, tokenHash) {
  return trx('refresh_tokens').where({ token_hash: tokenHash }).first().forUpdate();
}

export function revokeAllRefreshTokens(trx, userId) {
  return trx('refresh_tokens').where({ user_id: userId }).whereNull('revoked_at').update({ revoked_at: trx.fn.now(3) });
}
