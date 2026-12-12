import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { locationBody } from '../orders/orders.schemas.js';
import { createGeofenceService } from './geofence.service.js';

const eventSchema = { body: locationBody.extend({ event: z.literal('enter') }) };

// The phone reports that the customer entered the shop's geofence. Background detection is best effort: phones may delay or skip it.
export function createGeofenceRoutes({ db }) {
  const geofence = createGeofenceService({ db });
  const router = Router();
  router.use(authenticate(db), requireRole('customer'));
  router.post('/events', validate(eventSchema), async (req, res) => {
    const { event, ...point } = req.validated.body;
    res.json({ data: await geofence.processEvent(req.user, point) });
  });
  return router;
}
