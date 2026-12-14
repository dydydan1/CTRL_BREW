import { balanceColumn } from '../loyalty/points.service.js';

export function findAccount(db, id) {
  return db('users as u')
    .join('roles as r', 'r.id', 'u.role_id')
    .leftJoin('customer_profiles as cp', 'cp.user_id', 'u.id')
    .where('u.id', id)
    .first(
      'u.id', 'u.full_name', 'u.email', 'u.email_verified_at', 'u.mobile_number', 'u.mobile_verified_at',
      'u.preferred_language', 'u.profile_photo_url', 'u.created_at', 'r.code as role',
      balanceColumn(db), 'cp.nearby_promotions_opt_in', 'cp.location_permission_state',
    );
}

export function findPasswordHash(db, id, { forUpdate = false } = {}) {
  const query = db('users').where({ id }).first('password_hash', 'email');
  return forUpdate ? query.forUpdate() : query;
}

export function updateUser(trx, id, fields) {
  return trx('users').where({ id }).update(fields);
}

export function findUserIdByEmail(db, email) {
  return db('users').where({ email }).first('id');
}

// Matches only an active account, so two requests at once cannot both succeed.
export function markDeletionRequested(trx, id) {
  return trx('users').where({ id, status: 'active' }).update({ status: 'deletion_requested' });
}

export async function insertDeletionRequest(trx, row) {
  const [id] = await trx('account_deletion_requests').insert(row);
  return trx('account_deletion_requests').where({ id }).first('id', 'status', 'requested_at');
}
