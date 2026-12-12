import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createQuoteService } from './quote.service.js';
import { createOrdersService } from './orders.service.js';
import { createOrderSchema, orderIdSchema, quoteSchema } from './orders.schemas.js';

export function createOrdersRoutes({ db }) {
  const quotes = createQuoteService({ db });
  const orders = createOrdersService({ db });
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

  return router;
}
