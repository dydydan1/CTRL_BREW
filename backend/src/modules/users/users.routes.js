import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { sensitiveRateLimit } from '../../middleware/sensitiveRateLimit.js';
import { validate } from '../../middleware/validate.js';
import { createUsersService } from './users.service.js';
import { createUsersController } from './users.controller.js';
import { changePasswordSchema, deactivateSchema, updateProfileSchema } from './users.schemas.js';

export function createUsersRoutes({ db }) {
  const router = Router();
  const controller = createUsersController(createUsersService({ db }));

  router.use(authenticate(db));

  router.get('/me', controller.getMe);
  router.patch('/me', validate(updateProfileSchema), controller.updateMe);
  router.post('/me/change-password', sensitiveRateLimit(), validate(changePasswordSchema), controller.changePassword);
  router.post('/me/deactivate', requireRole('customer'), sensitiveRateLimit(), validate(deactivateSchema), controller.deactivate);

  return router;
}
