import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createSettingsService } from './settings.service.js';
import { setHoursSchema, updateSettingsSchema } from './settings.schemas.js';

const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });

// Public: the app shows opening hours without a login.
export function createBusinessRoutes({ db }) {
  const service = createSettingsService({ db });
  const router = Router();
  router.get('/', async (req, res) => res.json({ data: await service.read() }));
  return router;
}

// Staff and owner may read; only the owner (settings.manage) may change.
export function createSettingsRoutes({ db }) {
  const service = createSettingsService({ db });
  const router = Router();
  router.use(authenticate(db));
  router.get('/', requirePermission(db, 'settings.view'), async (req, res) => res.json({ data: await service.read() }));
  router.patch('/', requirePermission(db, 'settings.manage'), validate(updateSettingsSchema), async (req, res) => {
    res.json({ data: await service.update(req.user, req.validated.body, clientInfo(req)) });
  });
  router.put('/hours', requirePermission(db, 'settings.manage'), validate(setHoursSchema), async (req, res) => {
    res.json({ data: await service.setHours(req.user, req.validated.body.days, clientInfo(req)) });
  });
  return router;
}
