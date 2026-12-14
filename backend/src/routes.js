import { Router } from 'express';
import { createHealthRoutes } from './modules/health/health.routes.js';
import { createAuthRoutes } from './modules/auth/auth.routes.js';
import { createUsersRoutes } from './modules/users/users.routes.js';
import { createAvailabilityRoutes, createCatalogRoutes, createMenuRoutes } from './modules/catalog/catalog.routes.js';
import { createBusinessRoutes, createSettingsRoutes } from './modules/settings/settings.routes.js';
import { createOrdersRoutes, createQueueRoutes } from './modules/orders/orders.routes.js';
import { createPaymentsRoutes } from './modules/payments/payments.routes.js';
import { createLoyaltyRoutes, createRedemptionScanRoutes, createRewardsAdminRoutes, createRewardsMenuRoutes } from './modules/loyalty/loyalty.routes.js';
import { createCustomersAdminRoutes } from './modules/customers/customers.routes.js';
import { createDeletionRoutes } from './modules/customers/deletion.routes.js';
import { createReviewsAdminRoutes, createReviewsRoutes } from './modules/reviews/reviews.routes.js';
import { createFaqsAdminRoutes, createFaqsMenuRoutes } from './modules/content/faqs.routes.js';
import { createNotificationsRoutes } from './modules/notifications/notifications.routes.js';
import { createGeofenceRoutes } from './modules/geofence/geofence.routes.js';
import { createPromotionsAdminRoutes, createPromotionsMenuRoutes } from './modules/promotions/promotions.routes.js';

// Every versioned endpoint is mounted here, under /api/v1.
export function createApiRouter(dependencies) {
  const router = Router();
  router.use('/health', createHealthRoutes(dependencies));
  router.use('/auth', createAuthRoutes(dependencies));
  router.use('/users', createUsersRoutes(dependencies));
  router.use('/menu', createMenuRoutes(dependencies));
  router.use('/orders', createOrdersRoutes(dependencies));
  router.use('/rewards', createRewardsMenuRoutes(dependencies));
  router.use('/owner/rewards', createRewardsAdminRoutes(dependencies));
  router.use('/promotions', createPromotionsMenuRoutes(dependencies));
  router.use('/owner/promotions', createPromotionsAdminRoutes(dependencies));
  router.use('/owner/customers', createCustomersAdminRoutes(dependencies));
  router.use('/owner/deletion-requests', createDeletionRoutes(dependencies));
  router.use('/reviews', createReviewsRoutes(dependencies));
  router.use('/owner/reviews', createReviewsAdminRoutes(dependencies));
  router.use('/faqs', createFaqsMenuRoutes(dependencies));
  router.use('/owner/faqs', createFaqsAdminRoutes(dependencies));
  router.use('/notifications', createNotificationsRoutes(dependencies));
  router.use('/geofence', createGeofenceRoutes(dependencies));
  router.use('/redemptions', createRedemptionScanRoutes(dependencies));
  router.use('/loyalty', createLoyaltyRoutes(dependencies));
  router.use('/payments', createPaymentsRoutes(dependencies));
  router.use('/queue', createQueueRoutes(dependencies));
  router.use('/business', createBusinessRoutes(dependencies));
  router.use('/settings', createSettingsRoutes(dependencies));
  router.use('/catalog', createAvailabilityRoutes(dependencies));
  router.use('/catalog', createCatalogRoutes(dependencies));
  return router;
}
