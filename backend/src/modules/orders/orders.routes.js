import { Router } from 'express';
import { authenticate, requirePermission, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createQuoteService } from './quote.service.js';
import { createOrdersService } from './orders.service.js';
import { createQueueService } from './queue.service.js';
import { createProposalsService } from './proposals.service.js';
import { changeStatusSchema, createOrderSchema, declineTimeSchema, orderIdSchema, proposeTimeSchema, queueListSchema, quoteSchema } from './orders.schemas.js';

export function createOrdersRoutes({ db }) {
  const quotes = createQuoteService({ db });
  const orders = createOrdersService({ db });
  const proposals = createProposalsService({ db });
  const router = Router();

  // Public: the cart total can be shown before login. Nothing is saved.
  router.post('/quote', validate(quoteSchema), async (req, res) => {
    res.json({ data: await quotes.quote(req.validated.body) });
  });

  // Checkout needs a login (spec). Staff and owner do not place orders here.
  router.use(authenticate(db), requireRole('customer'));

  router.post('/', validate(createOrderSchema), async (req, res) => {
    const { order, created } = await orders.create(req.user, req.validated.body);
    res.status(created ? 201 : 200).json({ data: order });
  });
  router.get('/', async (req, res) => res.json({ data: await orders.listMine(req.user) }));
  router.get('/:id', validate(orderIdSchema), async (req, res) => {
    res.json({ data: await orders.getMine(req.user, req.validated.params.id) });
  });

  router.post('/:id/cancel', validate(orderIdSchema), async (req, res) => {
    res.json({ data: await orders.cancelMine(req.user, req.validated.params.id) });
  });

  router.post('/:id/time-proposal/accept', validate(orderIdSchema), async (req, res) => {
    await proposals.accept(req.user, req.validated.params.id);
    res.json({ data: await orders.getMine(req.user, req.validated.params.id) });
  });
  router.post('/:id/time-proposal/decline', validate(declineTimeSchema), async (req, res) => {
    await proposals.decline(req.user, req.validated.params.id, req.validated.body);
    res.json({ data: await orders.getMine(req.user, req.validated.params.id) });
  });

  return router;
}

// The shared staff queue. Staff and owner both hold orders.process.
export function createQueueRoutes({ db }) {
  const queue = createQueueService({ db });
  const proposals = createProposalsService({ db });
  const router = Router();
  router.use(authenticate(db), requirePermission(db, 'orders.process'));

  router.get('/orders', validate(queueListSchema), async (req, res) => res.json({ data: await queue.list(req.validated.query) }));
  router.get('/orders/:id', validate(orderIdSchema), async (req, res) => res.json({ data: await queue.get(req.validated.params.id) }));
  router.post('/orders/:id/status', validate(changeStatusSchema), async (req, res) => {
    const { id } = req.validated.params;
    res.json({ data: await queue.changeStatus(req.user, id, req.validated.body, { ipAddress: req.ip, requestId: req.id }) });
  });

  router.post('/orders/:id/propose-time', validate(proposeTimeSchema), async (req, res) => {
    const { id } = req.validated.params;
    await proposals.propose(req.user, id, req.validated.body, { ipAddress: req.ip, requestId: req.id });
    res.json({ data: await queue.get(id) });
  });

  return router;
}
