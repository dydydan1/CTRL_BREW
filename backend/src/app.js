import { randomUUID } from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { createApiRouter } from './routes.js';
import { createMailerFromEnv } from './services/mailer.js';
import { createXenditFromEnv } from './services/xendit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { AppError } from './utils/AppError.js';

export function createApp({ db, mailer = createMailerFromEnv(env, logger), xendit = createXenditFromEnv() }) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(pinoHttp({
    logger,
    genReqId(req, res) {
      const incoming = req.headers['x-request-id'];
      const id = typeof incoming === 'string' && /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
  }));

  app.use(helmet());
  // Mobile apps send no Origin header and are allowed; browsers must be on the allow-list.
  app.use(cors({ origin: env.CORS_ORIGINS }));
  app.use('/api', rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(req, res, next) {
      next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.'));
    },
  }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/v1', createApiRouter({ db, mailer, xendit }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
