import { z } from 'zod';
import { idParams } from '../catalog/categories.schemas.js';

const name = z.string().trim().min(1, 'Enter a reward name.').max(100);
const optionalText = (max) => z.string().trim().max(max).transform((value) => value || null).nullable();
// shortcut: images are https links for now; uploads wait for the image storage decision.
const imageUrl = z.url({ protocol: /^https$/, error: 'Enter an https image link.' }).max(2048);
const requiredPoints = z.number().int('Whole points only.').min(1).max(100_000);

export { idParams };

export const createRewardSchema = {
  body: z.strictObject({
    name,
    description: optionalText(1000).optional(),
    imageUrl: imageUrl.nullable().optional(),
    requiredPoints,
    isAvailable: z.boolean().optional(),
  }),
};

export const updateRewardSchema = {
  params: idParams,
  body: z.strictObject({
    name: name.optional(),
    description: optionalText(1000).optional(),
    imageUrl: imageUrl.nullable().optional(),
    requiredPoints: requiredPoints.optional(),
    isAvailable: z.boolean().optional(),
  }).refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.'),
};
