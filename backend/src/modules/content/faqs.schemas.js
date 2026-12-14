import { z } from 'zod';
import { idParams } from '../catalog/categories.schemas.js';

export { idParams };

const question = z.string().trim().min(1, 'Enter the question.').max(255);
const answer = z.string().trim().min(1, 'Enter the answer.').max(5000);
const sortOrder = z.number().int().min(0).max(100_000);

export const createFaqSchema = {
  body: z.strictObject({ question, answer, sortOrder: sortOrder.optional(), isPublished: z.boolean().optional() }),
};
export const updateFaqSchema = {
  params: idParams,
  body: z.strictObject({ question: question.optional(), answer: answer.optional(), sortOrder: sortOrder.optional(), isPublished: z.boolean().optional() })
    .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.'),
};
