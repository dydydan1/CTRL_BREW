import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createCategoriesService } from './categories.service.js';
import { createCategoriesController } from './categories.controller.js';
import { createCategorySchema, updateCategorySchema } from './categories.schemas.js';

// Public menu: no login, active items only.
export function createMenuRoutes({ db }) {
  const router = Router();
  const categories = createCategoriesController(createCategoriesService({ db }));

  router.get('/categories', categories.listMenu);

  return router;
}

// Owner tools: everything needs the catalog.manage permission.
export function createCatalogRoutes({ db }) {
  const router = Router();
  const categories = createCategoriesController(createCategoriesService({ db }));

  router.use(authenticate(db), requirePermission(db, 'catalog.manage'));

  router.get('/categories', categories.listAll);
  router.post('/categories', validate(createCategorySchema), categories.create);
  router.patch('/categories/:id', validate(updateCategorySchema), categories.update);

  return router;
}
