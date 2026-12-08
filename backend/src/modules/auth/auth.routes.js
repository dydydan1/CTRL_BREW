import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { sensitiveRateLimit } from '../../middleware/sensitiveRateLimit.js';
import { createAuthService } from './auth.service.js';
import { createAuthController } from './auth.controller.js';
import {
  forgotPasswordSchema, loginSchema, refreshTokenSchema, registerSchema,
  resendVerificationSchema, resetPasswordSchema, verifyEmailSchema,
} from './auth.schemas.js';

export function createAuthRoutes({ db, mailer }) {
  const router = Router();
  const controller = createAuthController(createAuthService({ db, mailer }));

  router.use(sensitiveRateLimit());

  router.post('/register', validate(registerSchema), controller.register);
  router.post('/verify-email', validate(verifyEmailSchema), controller.verifyEmail);
  router.post('/resend-verification', validate(resendVerificationSchema), controller.resendVerification);
  router.post('/login', validate(loginSchema), controller.login);
  router.post('/refresh', validate(refreshTokenSchema), controller.refresh);
  router.post('/logout', validate(refreshTokenSchema), controller.logout);
  router.post('/cancel-deletion', validate(loginSchema), controller.cancelDeletion);
  router.post('/forgot-password', validate(forgotPasswordSchema), controller.forgotPassword);
  router.post('/reset-password', validate(resetPasswordSchema), controller.resetPassword);

  return router;
}
