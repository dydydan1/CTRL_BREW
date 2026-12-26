import { z } from 'zod';
import { idParams } from '../catalog/categories.schemas.js';

export { idParams };

export const tokenParams = z.strictObject({ token: z.string().min(10).max(64) });
const label = z.string().trim().min(1, 'Enter a name, for example T1 or Counter.').max(40);

export const createServicePointSchema = {
  body: z.strictObject({ kind: z.enum(['table', 'counter']), label }),
};
export const updateServicePointSchema = {
  params: idParams,
  body: z.strictObject({ label: label.optional(), isActive: z.boolean().optional() })
    .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.'),
};
