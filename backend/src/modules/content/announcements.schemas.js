import { z } from 'zod';
import { idParams } from '../catalog/categories.schemas.js';

export { idParams };

const KINDS = ['shop_update', 'event', 'new_product', 'important_notice'];
// shortcut: images are https links for now; uploads wait for the image storage decision.
const imageUrl = z.url({ protocol: /^https$/, error: 'Enter an https image link.' }).max(2048);
const when = z.iso.datetime({ offset: true });

const fields = {
  title: z.string().trim().min(1, 'Enter a title.').max(100),
  body: z.string().trim().min(1, 'Enter the message.').max(5000),
  kind: z.enum(KINDS),
  imageUrl: imageUrl.nullable(),
  sendPush: z.boolean(),
  publishAt: when.nullable(),
};

export const createAnnouncementSchema = {
  body: z.strictObject({ ...fields, imageUrl: fields.imageUrl.optional(), sendPush: fields.sendPush.optional(), publishAt: fields.publishAt.optional(), publishNow: z.boolean().optional() })
    .refine((body) => !(body.publishNow && body.publishAt), 'Choose publish now or a publish time, not both.'),
};
export const updateAnnouncementSchema = {
  params: idParams,
  body: z.strictObject(Object.fromEntries(Object.entries(fields).map(([key, schema]) => [key, schema.optional()])))
    .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.'),
};
export const listAnnouncementsSchema = {
  query: z.strictObject({
    status: z.enum(['draft', 'scheduled', 'published', 'unpublished']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }),
};
export const publicListSchema = {
  query: z.strictObject({
    kind: z.enum(KINDS).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }),
};
