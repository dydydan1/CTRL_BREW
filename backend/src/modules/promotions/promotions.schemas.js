import { z } from 'zod';
import { idParams } from '../catalog/categories.schemas.js';

const title = z.string().trim().min(1, 'Enter a title.').max(100);
const optionalText = (max) => z.string().trim().max(max).transform((value) => value || null).nullable();
// shortcut: images are https links for now; uploads wait for the image storage decision.
const imageUrl = z.url({ protocol: /^https$/, error: 'Enter an https image link.' }).max(2048);
const when = z.iso.datetime({ offset: true });
const code = z.string().trim().min(3).max(30).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, - or _.');

const fields = {
  title,
  description: optionalText(1000),
  imageUrl: imageUrl.nullable(),
  offerType: z.enum(['percentage', 'fixed_amount', 'free_item']),
  percentOff: z.number().int().min(1).max(100).nullable(),
  amountOffCentavos: z.number().int().min(1).max(10_000_000).nullable(),
  freeProductId: z.number().int().positive().nullable(),
  redemptionMethod: z.enum(['automatic', 'code']),
  code: code.nullable(),
  minPurchaseCentavos: z.number().int().min(0).max(10_000_000),
  audience: z.enum(['all', 'new', 'returning', 'loyal']),
  loyalMinOrders: z.number().int().min(1).max(10_000).nullable(),
  visibility: z.enum(['general', 'nearby']),
  startsAt: when,
  endsAt: when,
  isActive: z.boolean(),
};

export { idParams };

export const createPromotionSchema = {
  body: z.strictObject({
    title: fields.title,
    description: fields.description.optional(),
    imageUrl: fields.imageUrl.optional(),
    offerType: fields.offerType,
    percentOff: fields.percentOff.optional(),
    amountOffCentavos: fields.amountOffCentavos.optional(),
    freeProductId: fields.freeProductId.optional(),
    redemptionMethod: fields.redemptionMethod,
    code: fields.code.optional(),
    minPurchaseCentavos: fields.minPurchaseCentavos.optional(),
    audience: fields.audience.optional(),
    loyalMinOrders: fields.loyalMinOrders.optional(),
    visibility: fields.visibility.optional(),
    startsAt: fields.startsAt,
    endsAt: fields.endsAt,
    isActive: fields.isActive.optional(),
  }),
};

export const updatePromotionSchema = {
  params: idParams,
  body: z.strictObject(Object.fromEntries(Object.entries(fields).map(([key, schema]) => [key, schema.optional()])))
    .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.'),
};
