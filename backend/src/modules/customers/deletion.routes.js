import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createDeletionService } from './deletion.service.js';
import { decideDeletionSchema, idParams, listDeletionsSchema } from './customers.schemas.js';

// Owner only (customers.manage).
export function createDeletionRoutes({ db, mailer }) {
  const deletions = createDeletionService({ db, mailer });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'customers.manage'));

  router.get('/', validate(listDeletionsSchema), async (req, res) => res.json({ data: await deletions.list(req.validated.query) }));
  router.get('/:id', validate({ params: idParams }), async (req, res) => res.json({ data: await deletions.get(req.validated.params.id) }));
  router.post('/:id/approve', validate(decideDeletionSchema), async (req, res) => {
    res.json({ data: await deletions.approve(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  router.post('/:id/reject', validate(decideDeletionSchema), async (req, res) => {
    res.json({ data: await deletions.reject(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  return router;
}
