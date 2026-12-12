import { z } from 'zod';
import { idParams } from './categories.schemas.js';

const name = z.string().trim().min(1, 'Enter a product name.').max(100, 'Product names are at most 100 characters.');
// Empty text clears the field.
const optionalText = (max) => z.string().trim().max(max).transform((value) => value || null).nullable();
// shortcut: images are links for now (https only); uploads wait for the image storage decision.
const imageUrl = z.url({ protocol: /^https$/, error: 'Enter an https image link.' }).max(2048);
const price = z.number().int('Enter the price in whole centavos, e.g. 12050 for PHP 120.50.').min(0).max(1_000_000);
const categoryId = z.number().int().positive();

export { idParams };

export const createProductSchema = {
  body: z.strictObject({
    categoryId,
    name,
    description: optionalText(1000).optional(),
    imageUrl: imageUrl.nullable().optional(),
    basePriceCentavos: price,
    isAvailable: z.boolean().optional(),
  }),
};

export const updateProductSchema = {
  params: idParams,
  body: z.strictObject({
    categoryId: categoryId.optional(),
    name: name.optional(),
    description: optionalText(1000).optional(),
    imageUrl: imageUrl.nullable().optional(),
    basePriceCentavos: price.optional(),
    isAvailable: z.boolean().optional(),
  }).refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.'),
};

const filterCategory = z.coerce.number().int().positive().optional();

export const menuProductsSchema = { query: z.object({ categoryId: filterCategory }) };

export const listProductsSchema = {
  query: z.object({
    categoryId: filterCategory,
    includeArchived: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  }),
};
