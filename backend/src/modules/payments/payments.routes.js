import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import { idParams } from '../catalog/categories.schemas.js';
import { guestTokenSchema } from '../orders/orders.schemas.js';
import { createCashService } from './cash.service.js';
import { createOnlineService } from './online.service.js';
import { createRefundsService } from './refunds.service.js';

const digest = (value) => createHash('sha256').update(String(value)).digest();

const REASONS = ['requested_by_customer', 'cancellation', 'duplicate', 'other'];
const createRefundSchema = {
  body: z.strictObject({
    paymentId: z.number().int().positive(),
    // Leave out to refund everything still refundable on the payment.
    amountCentavos: z.number().int().positive().optional(),
    reason: z.enum(REASONS),
    note: z.string().trim().min(1).max(255).optional(),
  }),
};
const listRefundsSchema = {
  query: z.strictObject({ status: z.enum(['pending_refund', 'processing', 'refunded', 'failed']).optional() }),
};

const startSchema = {
  params: idParams,
  body: z.strictObject({ method: z.enum(['gcash', 'maya']) }),
};

export function createPaymentsRoutes({ db, xendit, mailer }) {
  const cash = createCashService({ db, mailer });
  const online = createOnlineService({ db, xendit, mailer });
  const refunds = createRefundsService({ db, xendit });
  const clientInfo = (req) => ({ ipAddress: req.ip, requestId: req.id });
  const router = Router();

  // Xendit calls this. It has no login; the shared token proves who is calling.
  router.post('/webhooks/xendit', async (req, res) => {
    if (!xendit.webhookToken) throw new AppError(503, 'PAYMENTS_NOT_CONFIGURED', 'Online payment is not available right now.');
    const sent = req.get('x-callback-token');
    if (!sent || !timingSafeEqual(digest(sent), digest(xendit.webhookToken))) {
      throw new AppError(401, 'INVALID_WEBHOOK_TOKEN', 'Invalid callback token.');
    }
    // One address for payment and refund events; Xendit names the event.
    if (String(req.body?.event ?? '').startsWith('refund.')) await refunds.handleWebhook(req.body);
    else await online.handleWebhook(req.body);
    // Any 2xx tells Xendit not to resend.
    res.json({ data: { received: true } });
  });

  // A QR-code guest has no login: the secret token of their order is the proof that it is theirs.
  const guestOrder = async (token) => {
    const order = await db('orders').where({ guest_token: token }).first('id', 'user_id');
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    return order;
  };
  router.post('/guest/:token/online', validate({ ...guestTokenSchema, body: startSchema.body }), async (req, res) => {
    const order = await guestOrder(req.validated.params.token);
    res.status(201).json({ data: await online.start({ id: order.user_id }, order.id, req.validated.body.method) });
  });
  router.post('/guest/:token/online/check', validate(guestTokenSchema), async (req, res) => {
    const order = await guestOrder(req.validated.params.token);
    res.json({ data: await online.check({ id: order.user_id }, order.id) });
  });

  router.use(authenticate(db));

  // Customer pays for their own confirmed order with GCash or Maya.
  router.post('/orders/:id/online', requireRole('customer'), validate(startSchema), async (req, res) => {
    res.status(201).json({ data: await online.start(req.user, req.validated.params.id, req.validated.body.method) });
  });

  // Customer asks Xendit directly whether the payment went through (works without the webhook).
  router.post('/orders/:id/online/check', requireRole('customer'), validate({ params: idParams }), async (req, res) => {
    res.json({ data: await online.check(req.user, req.validated.params.id) });
  });

  // Needs payments.verify_cash (staff and owner).
  router.post('/orders/:id/cash', requirePermission(db, 'payments.verify_cash'), validate({ params: idParams }), async (req, res) => {
    res.status(201).json({ data: await cash.verify(req.user, req.validated.params.id, { ipAddress: req.ip, requestId: req.id }) });
  });

  // Refunds are the owner's job (refunds.manage).
  const manage = requirePermission(db, 'refunds.manage');
  router.post('/refunds', manage, validate(createRefundSchema), async (req, res) => {
    res.status(201).json({ data: await refunds.create(req.user, req.validated.body, clientInfo(req)) });
  });
  router.get('/refunds', manage, validate(listRefundsSchema), async (req, res) => res.json({ data: await refunds.list(req.validated.query) }));
  router.get('/refunds/:id', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await refunds.get(req.validated.params.id) }));
  router.post('/refunds/:id/process', manage, validate({ params: idParams }), async (req, res) => {
    res.json({ data: await refunds.process(req.user, req.validated.params.id, clientInfo(req)) });
  });
  router.post('/refunds/:id/complete-cash', manage, validate({ params: idParams }), async (req, res) => {
    res.json({ data: await refunds.completeCash(req.user, req.validated.params.id, clientInfo(req)) });
  });

  return router;
}
