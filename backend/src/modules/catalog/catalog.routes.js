import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createCategoriesService } from './categories.service.js';
import { createCategoriesController } from './categories.controller.js';
import { createCategorySchema, updateCategorySchema } from './categories.schemas.js';
import { createAvailabilityService } from './availability.service.js';
import { createAvailabilityController } from './availability.controller.js';
import { setAvailabilitySchema } from './availability.schemas.js';
import { createOptionsService } from './options.service.js';
import { createOptionsController } from './options.controller.js';
import {
  createChoiceSchema, createGroupSchema, setProductOptionGroupsSchema, updateChoiceSchema, updateGroupSchema,
} from './options.schemas.js';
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
  const options = createOptionsController(createOptionsService({ db }));

  router.use(authenticate(db), requirePermission(db, 'catalog.manage'));

  router.get('/categories', categories.listAll);
  router.post('/categories', validate(createCategorySchema), categories.create);
  router.patch('/categories/:id', validate(updateCategorySchema), categories.update);

  router.get('/products', validate(listProductsSchema), products.listAll);
  router.post('/products', validate(createProductSchema), products.create);
  router.get('/products/:id', validate({ params: idParams }), products.getDetail);
  router.put('/products/:id/option-groups', validate(setProductOptionGroupsSchema), products.setOptionGroups);
  router.patch('/products/:id', validate(updateProductSchema), products.update);
  router.post('/products/:id/archive', validate({ params: idParams }), products.archive);
  router.post('/products/:id/restore', validate({ params: idParams }), products.restore);

  router.get('/option-groups', options.listGroups);
  router.post('/option-groups', validate(createGroupSchema), options.createGroup);
  router.patch('/option-groups/:id', validate(updateGroupSchema), options.updateGroup);
  router.post('/option-groups/:id/choices', validate(createChoiceSchema), options.createChoice);
  router.patch('/option-choices/:id', validate(updateChoiceSchema), options.updateChoice);

  return router;
}

// The sold-out switch. Staff may use it too (catalog.availability), but nothing else in /catalog.
// Mount this router before createCatalogRoutes; it guards each route itself so other paths fall through.
export function createAvailabilityRoutes({ db }) {
  const router = Router();
  const availability = createAvailabilityController(createAvailabilityService({ db }));
  const guard = [authenticate(db), requirePermission(db, 'catalog.availability')];

  router.get('/availability', guard, availability.list);
  router.put('/products/:id/availability', guard, validate(setAvailabilitySchema), availability.setProduct);
  router.put('/option-choices/:id/availability', guard, validate(setAvailabilitySchema), availability.setChoice);

  return router;
}
