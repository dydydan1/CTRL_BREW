import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { sensitiveRateLimit } from '../../middleware/sensitiveRateLimit.js';
import { validate } from '../../middleware/validate.js';
import { createUsersService } from './users.service.js';
import { createUsersController } from './users.controller.js';
import {
  changeEmailSchema, changePasswordSchema, confirmEmailChangeSchema, deactivateSchema, deletionRequestSchema, updateProfileSchema,
} from './users.schemas.js';

export function createUsersRoutes({ db, mailer }) {
  const router = Router();
  const controller = createUsersController(createUsersService({ db, mailer }));

  router.use(authenticate(db));

  router.get('/me', controller.getMe);
  router.patch('/me', validate(updateProfileSchema), controller.updateMe);
  router.post('/me/change-password', sensitiveRateLimit(), validate(changePasswordSchema), controller.changePassword);
  router.post('/me/deactivate', requireRole('customer'), sensitiveRateLimit(), validate(deactivateSchema), controller.deactivate);
  router.post('/me/change-email', sensitiveRateLimit(), validate(changeEmailSchema), controller.changeEmail);
  router.post('/me/change-email/confirm', sensitiveRateLimit(), validate(confirmEmailChangeSchema), controller.confirmEmailChange);
  router.post('/me/deletion-request', requireRole('customer'), sensitiveRateLimit(), validate(deletionRequestSchema), controller.requestDeletion);

  return router;
}
