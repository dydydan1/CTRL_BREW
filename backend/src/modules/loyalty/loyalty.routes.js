import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createPointsService } from './points.service.js';
import { createRedemptionsService } from './redemptions.service.js';
import { createRewardsService } from './rewards.service.js';
import { createRewardSchema, idParams, updateRewardSchema } from './rewards.schemas.js';

const historySchema = {
  query: z.strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }),
};

const createRedemptionSchema = { body: z.strictObject({ rewardId: z.number().int().positive() }) };
const scanSchema = { body: z.strictObject({ token: z.string().min(1).max(200) }) };

// Customers can only read their points. Nothing here changes a balance.
export function createLoyaltyRoutes({ db }) {
  const points = createPointsService({ db });
  const redemptions = createRedemptionsService({ db });
  const router = Router();
  router.use(authenticate(db), requireRole('customer'));

  router.get('/', async (req, res) => res.json({ data: await points.summary(req.user.id) }));
  router.get('/transactions', validate(historySchema), async (req, res) => {
    res.json({ data: await points.history(req.user.id, req.validated.query) });
  });

  // Choosing a reward gives a QR code to show at the counter. Points are spent only when staff scan it.
  router.post('/redemptions', validate(createRedemptionSchema), async (req, res) => {
    res.status(201).json({ data: await redemptions.create(req.user, req.validated.body.rewardId) });
  });
  router.get('/redemptions', async (req, res) => res.json({ data: await redemptions.listMine(req.user) }));
  router.get('/redemptions/:id', validate({ params: idParams }), async (req, res) => {
    res.json({ data: await redemptions.getMine(req.user, req.validated.params.id) });
  });
  router.post('/redemptions/:id/cancel', validate({ params: idParams }), async (req, res) => {
    res.json({ data: await redemptions.cancel(req.user, req.validated.params.id) });
  });

  return router;
}

// Staff scan the customer's QR code (rewards.redeem: staff and owner).
export function createRedemptionScanRoutes({ db }) {
  const redemptions = createRedemptionsService({ db });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'rewards.redeem'));
  router.post('/scan', validate(scanSchema), async (req, res) => {
    res.json({ data: await redemptions.scan(req.user, req.validated.body.token, { ipAddress: req.ip, requestId: req.id }) });
  });
  return router;
}

// Public: the rewards customers can choose from.
export function createRewardsMenuRoutes({ db }) {
  const rewards = createRewardsService({ db });
  const router = Router();
  router.get('/', async (req, res) => res.json({ data: await rewards.listMenu() }));
  return router;
}

// Owner tools (rewards.manage).
export function createRewardsAdminRoutes({ db }) {
  const rewards = createRewardsService({ db });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'rewards.manage'));

  router.get('/', async (req, res) => res.json({ data: await rewards.listAll() }));
  router.post('/', validate(createRewardSchema), async (req, res) => {
    res.status(201).json({ data: await rewards.create(req.user, req.validated.body, clientInfo(req)) });
  });
  router.get('/:id', validate({ params: idParams }), async (req, res) => res.json({ data: await rewards.get(req.validated.params.id) }));
  router.patch('/:id', validate(updateRewardSchema), async (req, res) => {
    res.json({ data: await rewards.update(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });

  return router;
}
