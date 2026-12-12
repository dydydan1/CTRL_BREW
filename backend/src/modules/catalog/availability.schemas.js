import { z } from 'zod';
import { idParams } from './categories.schemas.js';

export const setAvailabilitySchema = {
  params: idParams,
  body: z.strictObject({ isAvailable: z.boolean() }),
};
