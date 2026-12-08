import { Router } from 'express';
import { createHealthRoutes } from './modules/health/health.routes.js';

// Every versioned endpoint is mounted here, under /api/v1.
export function createApiRouter(dependencies) {
  const router = Router();
  router.use('/health', createHealthRoutes(dependencies));
  return router;
}
