import { z } from 'zod';
import { idParams } from '../catalog/categories.schemas.js';

export { idParams };

const paging = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
};

export const listCustomersSchema = {
  query: z.strictObject({
    search: z.string().trim().min(1).max(100).optional(),
    status: z.enum(['active', 'deactivated', 'restricted', 'deletion_requested', 'anonymised']).optional(),
    ...paging,
  }),
};

export const pagedSchema = { params: idParams, query: z.strictObject(paging) };

// The owner always says why, so the audit trail explains every account change.
export const reasonSchema = {
  params: idParams,
  body: z.strictObject({ reason: z.string().trim().min(1, 'Say why.').max(255) }),
};

export const reactivateSchema = {
  params: idParams,
  body: z.strictObject({ reason: z.string().trim().min(1).max(255).optional() }).default({}),
};

// A manual correction: positive adds, negative removes. The reason is kept in the history and the audit log.
export const adjustPointsSchema = {
  params: idParams,
  body: z.strictObject({
    points: z.number().int().refine((n) => n !== 0, 'Points cannot be 0.').refine((n) => Math.abs(n) <= 1000, 'At most 1000 points at a time.'),
    reason: z.string().trim().min(1, 'Say why.').max(200),
  }),
};

export const listDeletionsSchema = {
  query: z.strictObject({ status: z.enum(['pending', 'completed', 'cancelled', 'rejected']).optional(), ...paging }),
};

export const decideDeletionSchema = {
  params: idParams,
  body: z.strictObject({ notes: z.string().trim().min(1).max(500).optional() }).default({}),
};
