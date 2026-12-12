import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createCategoriesService } from './categories.service.js';
import { createCategoriesController } from './categories.controller.js';
import { createCategorySchema, updateCategorySchema } from './categories.schemas.js';
import { createProductsService } from './products.service.js';
import { createProductsController } from './products.controller.js';
import {
  createProductSchema, idParams, listProductsSchema, menuProductsSchema, updateProductSchema,
} from './products.schemas.js';

// Public menu: no login, active items only.
export function createMenuRoutes({ db }) {
  const router = Router();
  const categories = createCategoriesController(createCategoriesService({ db }));
  const products = createProductsController(createProductsService({ db }));

  router.get('/categories', categories.listMenu);
  router.get('/products', validate(menuProductsSchema), products.listMenu);
  router.get('/products/:id', validate({ params: idParams }), products.getMenuProduct);

  return router;
}

// Owner tools: everything needs the catalog.manage permission.
export function createCatalogRoutes({ db }) {
  const router = Router();
  const categories = createCategoriesController(createCategoriesService({ db }));
  const products = createProductsController(createProductsService({ db }));

  router.use(authenticate(db), requirePermission(db, 'catalog.manage'));

  router.get('/categories', categories.listAll);
  router.post('/categories', validate(createCategorySchema), categories.create);
  router.patch('/categories/:id', validate(updateCategorySchema), categories.update);

  router.get('/products', validate(listProductsSchema), products.listAll);
  router.post('/products', validate(createProductSchema), products.create);
  router.patch('/products/:id', validate(updateProductSchema), products.update);
  router.post('/products/:id/archive', validate({ params: idParams }), products.archive);
  router.post('/products/:id/restore', validate({ params: idParams }), products.restore);

  return router;
}
