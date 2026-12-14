import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createFaqsService } from './faqs.service.js';
import { createFaqSchema, idParams, updateFaqSchema } from './faqs.schemas.js';

// Public: published FAQs in the owner's order. No login.
export function createFaqsMenuRoutes({ db }) {
  const faqs = createFaqsService({ db });
  const router = Router();
  router.get('/', async (req, res) => res.json({ data: await faqs.listPublic() }));
  return router;
}

// Owner only (content.manage).
export function createFaqsAdminRoutes({ db }) {
  const faqs = createFaqsService({ db });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'content.manage'));
  router.get('/', async (req, res) => res.json({ data: await faqs.listAll() }));
  router.post('/', validate(createFaqSchema), async (req, res) => {
    res.status(201).json({ data: await faqs.create(req.user, req.validated.body, clientInfo(req)) });
  });
  router.patch('/:id', validate(updateFaqSchema), async (req, res) => {
    res.json({ data: await faqs.update(req.user, req.validated.params.id, req.validated.body, clientInfo(req)) });
  });
  router.delete('/:id', validate({ params: idParams }), async (req, res) => {
    res.json({ data: await faqs.remove(req.user, req.validated.params.id, clientInfo(req)) });
  });
  return router;
}
