import { Router } from 'express';
import { authenticate, requirePermission, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createReviewsService } from './reviews.service.js';
import { createReviewSchema, listAdminSchema, mineSchema, moderateSchema, productReviewsSchema, publicListSchema } from './reviews.schemas.js';

// Public reads show approved reviews only. Customers can add reviews, never edit or delete them.
export function createReviewsRoutes({ db }) {
  const reviews = createReviewsService({ db });
  const router = Router();
  router.get('/', validate(publicListSchema), async (req, res) => res.json({ data: await reviews.listExperience(req.validated.query) }));
  router.get('/products/:productId', validate(productReviewsSchema), async (req, res) => {
    res.json({ data: await reviews.listForProduct(req.validated.params.productId, req.validated.query) });
  });
  router.post('/', authenticate(db), requireRole('customer'), validate(createReviewSchema), async (req, res) => {
    res.status(201).json({ data: await reviews.create(req.user, req.validated.body) });
  });
  router.get('/mine', authenticate(db), requireRole('customer'), validate(mineSchema), async (req, res) => {
    res.json({ data: await reviews.mine(req.user, req.validated.query) });
  });
  return router;
}

// Owner only (reviews.moderate).
export function createReviewsAdminRoutes({ db }) {
  const reviews = createReviewsService({ db });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'reviews.moderate'));
  router.get('/', validate(listAdminSchema), async (req, res) => res.json({ data: await reviews.listAdmin(req.validated.query) }));
  for (const [path, status] of [['approve', 'approved'], ['reject', 'rejected']]) {
    router.post(`/:id/${path}`, validate(moderateSchema), async (req, res) => {
      res.json({ data: await reviews.moderate(req.user, req.validated.params.id, status, req.validated.body, clientInfo(req)) });
    });
  }
  return router;
}
