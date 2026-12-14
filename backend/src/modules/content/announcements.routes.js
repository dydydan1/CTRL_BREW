import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createAnnouncementsService } from './announcements.service.js';
import {
  createAnnouncementSchema, idParams, listAnnouncementsSchema, publicListSchema, updateAnnouncementSchema,
} from './announcements.schemas.js';

// Public: published announcements, newest first. No login.
export function createAnnouncementsMenuRoutes({ db }) {
  const announcements = createAnnouncementsService({ db });
  const router = Router();
  router.get('/', validate(publicListSchema), async (req, res) => res.json({ data: await announcements.listPublic(req.validated.query) }));
  router.get('/:id', validate({ params: idParams }), async (req, res) => res.json({ data: await announcements.getPublic(req.validated.params.id) }));
  return router;
}

// Owner only (content.manage).
export function createAnnouncementsAdminRoutes({ db }) {
  const announcements = createAnnouncementsService({ db });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'content.manage'));
  router.get('/', validate(listAnnouncementsSchema), async (req, res) => res.json({ data: await announcements.listAll(req.validated.query) }));
  router.post('/', validate(createAnnouncementSchema), async (req, res) => {
    res.status(201).json({ data: await announcements.create(req.user, req.validated.body, clientInfo(req)) });
  });
  router.patch('/:id', validate(updateAnnouncementSchema), async (req, res) => {
    res.json({ data: await announcements.update(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  router.post('/:id/publish', validate({ params: idParams }), async (req, res) => {
    res.json({ data: await announcements.publishNow(req.user, req.validated.params.id, clientInfo(req)) });
  });
  router.post('/:id/unpublish', validate({ params: idParams }), async (req, res) => {
    res.json({ data: await announcements.unpublish(req.user, req.validated.params.id, clientInfo(req)) });
  });
  return router;
}
