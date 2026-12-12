import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createPointsService } from './points.service.js';

const historySchema = {
  query: z.strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }),
};

// Customers can only read their points. Nothing here changes a balance.
export function createLoyaltyRoutes({ db }) {
  const points = createPointsService({ db });
  const router = Router();
  router.use(authenticate(db), requireRole('customer'));

  router.get('/', async (req, res) => res.json({ data: await points.summary(req.user.id) }));
  router.get('/transactions', validate(historySchema), async (req, res) => {
    res.json({ data: await points.history(req.user.id, req.validated.query) });
  });

  return router;
}
