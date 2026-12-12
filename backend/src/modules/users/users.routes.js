import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { sensitiveRateLimit } from '../../middleware/sensitiveRateLimit.js';
import { validate } from '../../middleware/validate.js';
import { createUsersService } from './users.service.js';
import { createPrivacyService } from './privacy.service.js';
import { createUsersController } from './users.controller.js';
import {
  changeEmailSchema, privacySchema, changePasswordSchema, confirmEmailChangeSchema, deactivateSchema, deletionRequestSchema, updateProfileSchema,
} from './users.schemas.js';

export function createUsersRoutes({ db, mailer }) {
  const router = Router();
  const controller = createUsersController(createUsersService({ db, mailer }));

  const privacy = createPrivacyService({ db });

  router.use(authenticate(db));

  router.get('/me', controller.getMe);
  router.patch('/me', validate(updateProfileSchema), controller.updateMe);
  router.get('/me/privacy', requireRole('customer'), async (req, res) => res.json({ data: await privacy.get(req.user.id) }));
  router.patch('/me/privacy', requireRole('customer'), validate(privacySchema), async (req, res) => {
    res.json({ data: await privacy.update(req.user, req.validated.body, { ipAddress: req.ip, requestId: req.id }) });
  });
  router.post('/me/change-password', sensitiveRateLimit(), validate(changePasswordSchema), controller.changePassword);
  router.post('/me/deactivate', requireRole('customer'), sensitiveRateLimit(), validate(deactivateSchema), controller.deactivate);
  router.post('/me/change-email', sensitiveRateLimit(), validate(changeEmailSchema), controller.changeEmail);
  router.post('/me/change-email/confirm', sensitiveRateLimit(), validate(confirmEmailChangeSchema), controller.confirmEmailChange);
  router.post('/me/deletion-request', requireRole('customer'), sensitiveRateLimit(), validate(deletionRequestSchema), controller.requestDeletion);

  return router;
}
