import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import { createAuthService } from './auth.service.js';
import { createAuthController } from './auth.controller.js';
import {
  forgotPasswordSchema, loginSchema, refreshTokenSchema, registerSchema,
  resendVerificationSchema, resetPasswordSchema, verifyEmailSchema,
} from './auth.schemas.js';

export function createAuthRoutes({ db, mailer }) {
  const router = Router();
  const controller = createAuthController(createAuthService({ db, mailer }));

  router.use(rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(req, res, next) {
      next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait and try again.'));
    },
  }));

  router.post('/register', validate(registerSchema), controller.register);
  router.post('/verify-email', validate(verifyEmailSchema), controller.verifyEmail);
  router.post('/resend-verification', validate(resendVerificationSchema), controller.resendVerification);
  router.post('/login', validate(loginSchema), controller.login);
  router.post('/refresh', validate(refreshTokenSchema), controller.refresh);
  router.post('/logout', validate(refreshTokenSchema), controller.logout);
  router.post('/forgot-password', validate(forgotPasswordSchema), controller.forgotPassword);
  router.post('/reset-password', validate(resetPasswordSchema), controller.resetPassword);

  return router;
}
