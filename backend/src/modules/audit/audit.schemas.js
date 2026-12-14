import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
  .refine((value) => new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), 'Not a real date.');
const id = z.coerce.number().int().positive();

export const idParams = z.object({ id });
export const listAuditSchema = {
  query: z.strictObject({
    action: z.string().trim().min(1).max(64).optional(),
    entityType: z.string().trim().min(1).max(64).optional(),
    entityId: z.string().trim().min(1).max(64).optional(),
    actorId: id.optional(),
    actorRole: z.enum(['owner', 'staff', 'customer', 'system']).optional(),
    from: day.optional(),
    to: day.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }).refine((q) => !(q.from && q.to && q.from > q.to), { message: '"from" must not be after "to".', path: ['from'] }),
};
