import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { createQuoteService } from './quote.service.js';
import { quoteSchema } from './orders.schemas.js';

export function createOrdersRoutes({ db }) {
  const quotes = createQuoteService({ db });
  const router = Router();

  // Public: the cart total can be shown before login. Nothing is saved.
  router.post('/quote', validate(quoteSchema), async (req, res) => {
    res.json({ data: await quotes.quote(req.validated.body) });
  });

  return router;
}
