import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createStaffService } from './staff.service.js';
import { createStaffSchema, idParams, listStaffSchema, reactivateSchema, reasonSchema, resetPasswordSchema } from './staff.schemas.js';

// Owner only (staff.manage).
export function createStaffAdminRoutes({ db }) {
  const staff = createStaffService({ db });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'staff.manage'));

  router.get('/', validate(listStaffSchema), async (req, res) => res.json({ data: await staff.list(req.validated.query) }));
  router.get('/:id', validate({ params: idParams }), async (req, res) => res.json({ data: await staff.get(req.validated.params.id) }));
  router.post('/', validate(createStaffSchema), async (req, res) => {
    res.status(201).json({ data: await staff.create(req.user, req.validated.body, clientInfo(req)) });
  });
  router.post('/:id/deactivate', validate(reasonSchema), async (req, res) => {
    res.json({ data: await staff.deactivate(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  router.post('/:id/reactivate', validate(reactivateSchema), async (req, res) => {
    res.json({ data: await staff.reactivate(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  router.post('/:id/reset-password', validate(resetPasswordSchema), async (req, res) => {
    res.json({ data: await staff.resetPassword(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  return router;
}
