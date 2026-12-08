import { z } from 'zod';

export const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.'));

// Accepts 09XXXXXXXXX, 9XXXXXXXXX, 639XXXXXXXXX or +639XXXXXXXXX (spaces and dashes allowed)
// and stores the international form +639XXXXXXXXX.
const philippineMobile = z.string().trim()
  .transform((value) => value.replace(/[\s-]/g, ''))
  .refine((value) => /^(\+?63|0)?9\d{9}$/.test(value), 'Enter a valid Philippine mobile number, e.g. 09171234567.')
  .transform((value) => `+63${value.slice(-10)}`);

// Length-based policy (NIST SP 800-63B): at least 8 characters, no forced character classes.
export const password = z.string().min(8, 'Password must be at least 8 characters.').max(128, 'Password must be at most 128 characters.');

const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.');

export const registerSchema = {
  body: z.object({
    fullName: z.string().trim().min(2, 'Enter your full name.').max(120),
    email,
    mobileNumber: philippineMobile,
    password,
    confirmPassword: z.string(),
  })
    .refine((body) => body.password === body.confirmPassword, {
      path: ['confirmPassword'],
      message: 'Passwords do not match.',
    })
    .refine((body) => body.password.toLowerCase() !== body.email, {
      path: ['password'],
      message: 'Password must not be your email address.',
    }),
};

export const verifyEmailSchema = {
  body: z.object({ email, code }),
};

export const resendVerificationSchema = {
  body: z.object({ email }),
};

export const loginSchema = {
  body: z.object({ email, password: z.string().min(1).max(128) }),
};

export const refreshTokenSchema = {
  body: z.object({ refreshToken: z.string().min(20).max(200) }),
};

export const forgotPasswordSchema = {
  body: z.object({ email }),
};

export const resetPasswordSchema = {
  body: z.object({ email, code, newPassword: password, confirmPassword: z.string() })
    .refine((body) => body.newPassword === body.confirmPassword, {
      path: ['confirmPassword'],
      message: 'Passwords do not match.',
    })
    .refine((body) => body.newPassword.toLowerCase() !== body.email, {
      path: ['newPassword'],
      message: 'Password must not be your email address.',
    }),
};
