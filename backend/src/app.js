import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { uploadsDir } from './modules/uploads/uploads.routes.js';
import { createApiRouter } from './routes.js';
import { createMailerFromEnv } from './services/mailer.js';
import { createXenditFromEnv } from './services/xendit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { AppError } from './utils/AppError.js';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend');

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

  // The web app's product photos are https links, so images may come from any https host; scripts stay same-origin only.
  // Browsers treat http://localhost as secure, but Safari upgrades it to https, so that rule is for production only.
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        'img-src': ["'self'", 'data:', 'https:'],
        'upgrade-insecure-requests': env.NODE_ENV === 'production' ? [] : null,
      },
    },
  }));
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

  // Uploaded photos. Random names, so they are cached for a long time; nosniff stops a browser guessing another type.
  app.use('/uploads', express.static(uploadsDir(), { maxAge: '30d', immutable: true, index: false, dotfiles: 'deny', setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
  app.use('/api/v1', createApiRouter({ db, mailer, xendit }));

  // The web app (frontend/): plain files, hash routes, so no fallback route is needed.
  app.use(express.static(WEB_DIR));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
