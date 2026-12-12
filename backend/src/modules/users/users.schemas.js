import { z } from 'zod';
import { email, password } from '../auth/auth.schemas.js';

export const updateProfileSchema = {
  body: z.strictObject({
    fullName: z.string().trim().min(2, 'Enter your full name.').max(120).optional(),
    preferredLanguage: z.enum(['en', 'fil']).optional(),
  }).refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.'),
};

export const changePasswordSchema = {
  body: z.object({
    currentPassword: z.string().min(1, 'Enter your current password.').max(128),
    newPassword: password,
    confirmPassword: z.string(),
  })
    .refine((body) => body.newPassword === body.confirmPassword, {
      path: ['confirmPassword'],
      message: 'Passwords do not match.',
    })
    .refine((body) => body.newPassword !== body.currentPassword, {
      path: ['newPassword'],
      message: 'The new password must be different from the current one.',
    }),
};

export const deactivateSchema = {
  body: z.object({ password: z.string().min(1, 'Enter your password.').max(128) }),
};

export const changeEmailSchema = {
  body: z.object({ newEmail: email, password: z.string().min(1, 'Enter your password.').max(128) }),
};

export const confirmEmailChangeSchema = {
  body: z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.') }),
};

export const deletionRequestSchema = {
  body: z.object({
    password: z.string().min(1, 'Enter your password.').max(128),
    reason: z.string().trim().max(500).optional(),
  }),
};

// Marketing consent and location permission are two separate choices. The app reports the permission the phone gave it.
export const privacySchema = {
  body: z.strictObject({
    nearbyPromotionsOptIn: z.boolean().optional(),
    locationPermissionState: z.enum(['unknown', 'denied', 'foreground', 'background']).optional(),
  }).refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.'),
};
