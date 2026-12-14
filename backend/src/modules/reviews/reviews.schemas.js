import { z } from 'zod';

const paging = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
};
const id = z.coerce.number().int().positive();

export const createReviewSchema = {
  body: z.strictObject({
    orderId: z.number().int().positive(),
    productId: z.number().int().positive().optional(),
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().min(1).max(1000).optional(),
  }),
};
export const publicListSchema = { query: z.strictObject(paging) };
export const productReviewsSchema = { params: z.object({ productId: id }), query: z.strictObject(paging) };
export const mineSchema = { query: z.strictObject(paging) };
export const listAdminSchema = {
  query: z.strictObject({
    status: z.enum(['pending', 'approved', 'rejected']).optional(),
    productId: id.optional(),
    ...paging,
  }),
};
export const moderateSchema = {
  params: z.object({ id }),
  body: z.strictObject({ note: z.string().trim().min(1).max(255).optional() }).default({}),
};
