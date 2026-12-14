import { Router } from 'express';
import { AppError } from '../../utils/AppError.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { idParams, listAuditSchema } from './audit.schemas.js';

const view = (row) => ({
  id: row.id,
  createdAt: row.created_at.toISOString(),
  actor: { id: row.actor_user_id, role: row.actor_role, name: row.actor_name },
  action: row.action,
  entityType: row.entity_type,
  entityId: row.entity_id,
  metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata,
  ipAddress: row.ip_address,
  requestId: row.request_id,
});

// Read only: the log can be searched and opened, never changed or deleted. Owner only (audit.view).
export function createAuditRoutes({ db }) {
  const rows = () => db('audit_logs as a').leftJoin('users as u', 'u.id', 'a.actor_user_id').select('a.*', 'u.full_name as actor_name');
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'audit.view'));

  router.get('/', validate(listAuditSchema), async (req, res) => {
    const { action, entityType, entityId, actorId, actorRole, from, to, limit, offset } = req.validated.query;
    const query = rows();
    if (action) query.where('a.action', action);
    if (entityType) query.where('a.entity_type', entityType);
    if (entityId) query.where('a.entity_id', entityId);
    if (actorId) query.where('a.actor_user_id', actorId);
    if (actorRole) query.where('a.actor_role', actorRole);
    // Days are Philippine days (UTC+8).
    if (from) query.where('a.created_at', '>=', new Date(`${from}T00:00:00+08:00`));
    if (to) query.where('a.created_at', '<', new Date(new Date(`${to}T00:00:00+08:00`).getTime() + 24 * 3600 * 1000));
    const [{ n }] = await query.clone().clearSelect().clearOrder().count({ n: '*' });
    const items = await query.orderBy('a.id', 'desc').limit(limit).offset(offset);
    res.json({ data: { items: items.map(view), total: Number(n) } });
  });

  // The action names that exist, for a filter list.
  router.get('/actions', async (req, res) => {
    res.json({ data: await db('audit_logs').distinct('action').orderBy('action').pluck('action') });
  });

  router.get('/:id', validate({ params: idParams }), async (req, res) => {
    const row = await rows().where('a.id', req.validated.params.id).first();
    if (!row) throw new AppError(404, 'AUDIT_LOG_NOT_FOUND', 'Audit log entry not found.');
    res.json({ data: view(row) });
  });
  return router;
}
