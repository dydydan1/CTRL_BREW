import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createPromotionPerformanceService } from './performance.service.js';
import { createPromotionsService } from './promotions.service.js';
import { createPromotionSchema, idParams, updatePromotionSchema } from './promotions.schemas.js';

// Public: promotions that are running now.
export function createPromotionsMenuRoutes({ db }) {
  const promotions = createPromotionsService({ db });
  const router = Router();
  router.get('/', async (req, res) => res.json({ data: await promotions.listPublic() }));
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
