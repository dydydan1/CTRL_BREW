import { Router } from 'express';
import { createHealthController } from './health.controller.js';

export function createHealthRoutes({ db }) {
  const router = Router();
  router.get('/', createHealthController(db));
  return router;
}
