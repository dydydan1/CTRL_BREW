import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { isOpenAt } from './schedule.js';
import { createSettingsService } from './settings.service.js';
import { importHolidaysSchema, removeSpecialDaySchema, setHoursSchema, setLocationSchema, setSpecialDaySchema, updateSettingsSchema } from './settings.schemas.js';

const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });

// Public: the app shows opening hours without a login.
export function createBusinessRoutes({ db }) {
  const service = createSettingsService({ db });
  const router = Router();
  router.get('/', async (req, res) => {
    const settings = await service.read();
    res.json({ data: { ...settings, isOpenNow: isOpenAt(settings, new Date()) } });
  });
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
  router.put('/location', requirePermission(db, 'settings.manage'), validate(setLocationSchema), async (req, res) => {
    res.json({ data: await service.setLocation(req.user, req.validated.body, clientInfo(req)) });
  });
  router.put('/hours', requirePermission(db, 'settings.manage'), validate(setHoursSchema), async (req, res) => {
    res.json({ data: await service.setHours(req.user, req.validated.body.days, clientInfo(req)) });
  });
  router.post('/special-days/import-holidays', requirePermission(db, 'settings.manage'), validate(importHolidaysSchema), async (req, res) => {
    res.status(201).json({ data: await service.importHolidays(req.user, req.validated.body.year, clientInfo(req)) });
  });
  router.put('/special-days/:date', requirePermission(db, 'settings.manage'), validate(setSpecialDaySchema), async (req, res) => {
    res.json({ data: await service.setSpecialDay(req.user, req.validated.params.date, req.validated.body, clientInfo(req)) });
  });
  router.delete('/special-days/:date', requirePermission(db, 'settings.manage'), validate(removeSpecialDaySchema), async (req, res) => {
    res.json({ data: await service.removeSpecialDay(req.user, req.validated.params.date, clientInfo(req)) });
  });
  return router;
}
