import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createCustomersService } from './customers.service.js';
import { adjustPointsSchema, idParams, listCustomersSchema, pagedSchema, reactivateSchema, reasonSchema } from './customers.schemas.js';

// Owner only (customers.manage).
export function createCustomersAdminRoutes({ db }) {
  const customers = createCustomersService({ db });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'customers.manage'));

  router.get('/', validate(listCustomersSchema), async (req, res) => res.json({ data: await customers.list(req.validated.query) }));
  router.get('/:id', validate({ params: idParams }), async (req, res) => res.json({ data: await customers.get(req.validated.params.id) }));
  router.get('/:id/orders', validate(pagedSchema), async (req, res) => {
    res.json({ data: await customers.orders(req.validated.params.id, req.validated.query) });
  });
  router.get('/:id/loyalty', validate(pagedSchema), async (req, res) => {
    res.json({ data: await customers.loyalty(req.validated.params.id, req.validated.query) });
  });
  router.get('/:id/redemptions', validate(pagedSchema), async (req, res) => {
    res.json({ data: await customers.redemptions(req.validated.params.id, req.validated.query) });
  });

  router.post('/:id/points', validate(adjustPointsSchema), async (req, res) => {
    res.status(201).json({ data: await customers.adjustPoints(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });

  router.post('/:id/deactivate', validate(reasonSchema), async (req, res) => {
    res.json({ data: await customers.deactivate(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  router.post('/:id/restrict', validate(reasonSchema), async (req, res) => {
    res.json({ data: await customers.restrict(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  router.post('/:id/reactivate', validate(reactivateSchema), async (req, res) => {
    res.json({ data: await customers.reactivate(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  return router;
}
