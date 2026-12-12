import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { idParams } from '../catalog/categories.schemas.js';
import { CATEGORIES, createNotificationsService } from './notifications.service.js';

const listSchema = {
  query: z.strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    unreadOnly: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  }),
};

// The docs show tokens like ExponentPushToken[...]; ExpoPushToken[...] is accepted too, since the docs do not state the exact prefix rule.
const tokenBody = z.strictObject({ token: z.string().regex(/^Expo(nent)?PushToken\[[^\]\s]+\]$/, 'Not an Expo push token.').max(255) });
const registerSchema = { body: tokenBody.extend({ platform: z.enum(['ios', 'android']) }) };
const removeSchema = { body: tokenBody };
const preferencesSchema = {
  body: z.strictObject(Object.fromEntries(CATEGORIES.map((category) => [category, z.boolean().optional()])))
    .refine((body) => Object.keys(body).length > 0, 'Send at least one category.'),
};

// Customers read their own notifications and choose what they receive.
export function createNotificationsRoutes({ db }) {
  const service = createNotificationsService({ db });
  const router = Router();
  router.use(authenticate(db), requireRole('customer'));

  router.get('/', validate(listSchema), async (req, res) => res.json({ data: await service.list(req.user.id, req.validated.query) }));
  router.post('/read-all', async (req, res) => res.json({ data: await service.markAllRead(req.user.id) }));

  router.get('/preferences', async (req, res) => res.json({ data: await service.getPreferences(req.user.id) }));
  router.patch('/preferences', validate(preferencesSchema), async (req, res) => {
    res.json({ data: await service.setPreferences(req.user.id, req.validated.body) });
  });

  router.post('/push-tokens', validate(registerSchema), async (req, res) => {
    res.json({ data: await service.registerToken(req.user.id, req.validated.body) });
  });
  router.delete('/push-tokens', validate(removeSchema), async (req, res) => {
    res.json({ data: await service.removeToken(req.user.id, req.validated.body.token) });
  });

  router.post('/:id/read', validate({ params: idParams }), async (req, res) => {
    res.json({ data: await service.markRead(req.user.id, req.validated.params.id) });
  });
  return router;
}
