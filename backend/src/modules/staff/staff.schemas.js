import { z } from 'zod';
import { idParams } from '../catalog/categories.schemas.js';
import { email } from '../auth/auth.schemas.js';

export { idParams };

// Staff sign in with a password the owner hands over, so the bar is higher than for customers.
const staffPassword = z.string().min(12, 'Password must be at least 12 characters.').max(128);

export const createStaffSchema = {
  body: z.strictObject({
    fullName: z.string().trim().min(2, 'Enter the full name.').max(120),
    email,
    password: staffPassword,
  }).refine((b) => b.password.toLowerCase() !== b.email, { path: ['password'], message: 'The password must not be the email address.' }),
};

export const listStaffSchema = {
  query: z.strictObject({
    search: z.string().trim().min(1).max(100).optional(),
    status: z.enum(['active', 'deactivated']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }),
};

export const reasonSchema = {
  params: idParams,
  body: z.strictObject({ reason: z.string().trim().min(1, 'Say why.').max(255) }),
};

export const reactivateSchema = {
  params: idParams,
  body: z.strictObject({ reason: z.string().trim().min(1).max(255).optional() }).default({}),
};

export const resetPasswordSchema = {
  params: idParams,
  body: z.strictObject({ newPassword: staffPassword }),
};
