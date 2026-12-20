import { z } from 'zod';

// A photo is either an https link or a file this server saved: /uploads/<uuid>.<jpg|png|webp>.
export const UPLOAD_PATH = /^\/uploads\/[0-9a-f-]{36}\.(jpg|png|webp)$/;
export const imageUrl = z.string().trim().max(2048).refine(
  (value) => UPLOAD_PATH.test(value) || z.url({ protocol: /^https$/ }).safeParse(value).success,
  'Enter an https image link or upload a photo.',
);
