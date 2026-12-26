import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createServicePointsService } from './service-points.service.js';
import { createServicePointSchema, tokenParams, updateServicePointSchema } from './service-points.schemas.js';

// Public: the QR code's destination. No login.
export function createServicePointsMenuRoutes({ db }) {
  const points = createServicePointsService({ db });
  const router = Router();
  router.get('/:token', validate({ params: tokenParams }), async (req, res) => {
    res.json({ data: await points.findByToken(req.validated.params.token) });
  });
  return router;
}

// Owner only (settings.manage).
export function createServicePointsAdminRoutes({ db }) {
  const points = createServicePointsService({ db });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'settings.manage'));
  router.get('/', async (req, res) => res.json({ data: await points.listAll() }));
  router.post('/', validate(createServicePointSchema), async (req, res) => {
    res.status(201).json({ data: await points.create(req.user, req.validated.body, clientInfo(req)) });
  });
  router.patch('/:id', validate(updateServicePointSchema), async (req, res) => {
    res.json({ data: await points.update(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  return router;
}
