import { z } from 'zod';

const name = z.string().trim().min(1, 'Enter a category name.').max(60, 'Category names are at most 60 characters.');
const sortOrder = z.number().int().min(0).max(10_000);
export const idParams = z.object({ id: z.coerce.number().int().positive() });

export const createCategorySchema = {
  body: z.strictObject({ name, sortOrder: sortOrder.optional(), isActive: z.boolean().optional() }),
};

export const updateCategorySchema = {
  params: idParams,
  body: z.strictObject({ name: name.optional(), sortOrder: sortOrder.optional(), isActive: z.boolean().optional() })
    .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.'),
};
