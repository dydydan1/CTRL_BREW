import { errors } from 'jose';
import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/tokens.js';

// Requires a valid access token and an active, verified account.
// The account is re-read on every request, so a deactivation takes effect immediately.
export function authenticate(db) {
  return async (req, res, next) => {
    const [scheme, token] = (req.get('authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      return next(new AppError(401, 'UNAUTHENTICATED', 'Log in to continue.'));
    }

    let claims;
    try {
      claims = await verifyAccessToken(token);
    } catch (error) {
      return next(error instanceof errors.JWTExpired
        ? new AppError(401, 'TOKEN_EXPIRED', 'Your session has expired. Refresh it or log in again.')
        : new AppError(401, 'INVALID_TOKEN', 'Log in to continue.'));
    }

    const user = await db('users as u')
      .join('roles as r', 'r.id', 'u.role_id')
      .where('u.id', claims.userId)
      .first('u.id', 'u.status', 'u.email_verified_at', 'r.code as role');

    if (!user || user.status !== 'active' || !user.email_verified_at) {
      return next(new AppError(401, 'ACCOUNT_NOT_ACTIVE', 'This account cannot be used right now.'));
    }

    // The role comes from the database, not the token, so a role change applies at once.
    req.user = { id: user.id, role: user.role };
    next();
  };
}

export function requireRole(...roles) {
  return (req, res, next) => (roles.includes(req.user?.role)
    ? next()
    : next(new AppError(403, 'FORBIDDEN', 'You do not have access to this.')));
}

export function requirePermission(db, permissionCode) {
  return async (req, res, next) => {
    const granted = await db('role_permissions as rp')
      .join('roles as r', 'r.id', 'rp.role_id')
      .join('permissions as p', 'p.id', 'rp.permission_id')
      .where({ 'r.code': req.user?.role, 'p.code': permissionCode })
      .first('rp.role_id');
    return granted ? next() : next(new AppError(403, 'FORBIDDEN', 'You do not have access to this.'));
  };
}

// For public endpoints that behave better when the caller is logged in. No token means anonymous; a bad token is still refused.
export function optionalAuthenticate(db) {
  const required = authenticate(db);
  return (req, res, next) => (req.get('authorization') ? required(req, res, next) : next());
}
