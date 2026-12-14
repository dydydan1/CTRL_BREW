import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createInsightsService } from './insights.service.js';
import { createSalesService } from './sales.service.js';
import { productsSchema, rangeSchema, revenueSchema } from './analytics.schemas.js';

// Owner only (analytics.view). Every report takes ?from=YYYY-MM-DD&to=YYYY-MM-DD in Philippine days; the default is the last 30 days.
export function createAnalyticsRoutes({ db }) {
  const sales = createSalesService({ db });
  const insights = createInsightsService({ db });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'analytics.view'));
  router.get('/revenue', validate(revenueSchema), async (req, res) => res.json({ data: await sales.revenue(req.validated.query) }));
  router.get('/orders', validate(rangeSchema), async (req, res) => res.json({ data: await sales.orders(req.validated.query) }));
  router.get('/payments', validate(rangeSchema), async (req, res) => res.json({ data: await sales.payments(req.validated.query) }));
  router.get('/products', validate(productsSchema), async (req, res) => res.json({ data: await insights.products(req.validated.query) }));
  router.get('/customers', validate(rangeSchema), async (req, res) => res.json({ data: await insights.customers(req.validated.query) }));
  router.get('/loyalty', validate(rangeSchema), async (req, res) => res.json({ data: await insights.loyalty(req.validated.query) }));
  router.get('/promotions', validate(rangeSchema), async (req, res) => res.json({ data: await insights.promotions(req.validated.query) }));
  return router;
}
