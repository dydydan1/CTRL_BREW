import { Router } from 'express';
import { authenticate, requirePermission, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createPromotionPerformanceService } from './performance.service.js';
import { createPromotionsService } from './promotions.service.js';
import { locationBody } from '../orders/orders.schemas.js';
import { createPromotionSchema, idParams, updatePromotionSchema } from './promotions.schemas.js';

// Public: promotions that are running now. Nearby-only ones need the customer's position.
export function createPromotionsMenuRoutes({ db }) {
  const promotions = createPromotionsService({ db });
  const router = Router();
  router.get('/', async (req, res) => res.json({ data: await promotions.listPublic() }));
  // POST so the position stays out of URLs and logs. The app sends where the customer is now; nothing is stored.
  router.post('/nearby', authenticate(db), requireRole('customer'), validate({ body: locationBody }), async (req, res) => {
    res.json({ data: await promotions.listNearby(req.user.id, req.validated.body) });
  });
  return router;
}

// Owner tools (promotions.manage). Pause or resume with PATCH { isActive }.
export function createPromotionsAdminRoutes({ db }) {
  const promotions = createPromotionsService({ db });
  const performance = createPromotionPerformanceService({ db });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'promotions.manage'));

  router.get('/', async (req, res) => res.json({ data: await promotions.listAll() }));
  router.post('/', validate(createPromotionSchema), async (req, res) => {
    res.status(201).json({ data: await promotions.create(req.user, req.validated.body, clientInfo(req)) });
  });
  // Must come before /:id. Gross sales, discounts and net revenue are kept apart.
  router.get('/performance', async (req, res) => res.json({ data: await performance.list() }));
  router.get('/:id/performance', validate({ params: idParams }), async (req, res) => {
    res.json({ data: await performance.get(req.validated.params.id) });
  });
  router.get('/:id', validate({ params: idParams }), async (req, res) => res.json({ data: await promotions.get(req.validated.params.id) }));
  router.patch('/:id', validate(updatePromotionSchema), async (req, res) => {
    res.json({ data: await promotions.update(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  return router;
}
