import { z } from 'zod';
import { idParams } from '../catalog/categories.schemas.js';

const id = z.number().int().positive();

// Plain text for the barista. No control characters (they could break the queue screen or logs).
const lineNote = z.string().trim().min(1).max(140, 'Keep the note to 140 characters.')
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'The note may not contain control characters.');

const item = z.strictObject({
  productId: id,
  quantity: z.number().int().min(1).max(20),
  selections: z.array(z.strictObject({
    optionGroupId: id,
    choiceIds: z.array(id).max(30),
  })).max(30).default([]),
  note: lineNote.optional(),
});

// Where the customer is right now. Used for the nearby check and then forgotten; never stored.
export const locationBody = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const quoteSchema = {
  body: z.strictObject({
    orderType: z.enum(['dine_in', 'takeout']),
    // Leave out (or null) for an immediate order.
    scheduledFor: z.iso.datetime({ offset: true }).nullish(),
    items: z.array(item).min(1).max(30),
    // Only the code is sent; the discount amount is always worked out by the server.
    promoCode: z.string().trim().min(3).max(30).optional(),
    location: locationBody.optional(),
  }),
};

export const createOrderSchema = {
  // servicePointToken is set when the customer scanned a table or counter QR code.
  body: quoteSchema.body.extend({ clientRequestId: z.uuid(), servicePointToken: z.string().min(10).max(64).optional() }),
};

export const orderIdSchema = { params: idParams };

const STATUSES = ['pending', 'confirmed', 'preparing', 'ready_for_pickup', 'completed', 'rejected', 'cancelled'];

export const queueListSchema = {
  query: z.strictObject({ status: z.enum(STATUSES).optional() }),
};

// expectedStatus is what the staff member saw on screen; if someone else changed the order meanwhile, the update is refused.
export const changeStatusSchema = {
  params: idParams,
  body: z.strictObject({
    expectedStatus: z.enum(STATUSES),
    status: z.enum(STATUSES),
    note: z.string().trim().min(1).max(255).optional(),
  }),
};

export const proposeTimeSchema = {
  params: idParams,
  body: z.strictObject({ proposedFor: z.iso.datetime({ offset: true }), note: z.string().trim().min(1).max(255).optional() }),
};

export const declineTimeSchema = {
  params: idParams,
  body: z.strictObject({ requestedFor: z.iso.datetime({ offset: true }).optional() }),
};

// A guest order from a QR code: the same order plus the table or counter token and a name and phone number.
export const guestOrderSchema = {
  body: createOrderSchema.body.extend({
    servicePointToken: z.string().min(10).max(64),
    // Guests order for now only: they have no account to answer a suggested new time.
    scheduledFor: z.null().optional(),
    guestName: z.string().trim().min(1, 'Enter your name.').max(60),
    guestPhone: z.string().trim().regex(/^(\+63|0)9\d{9}$/, 'Enter a Philippine mobile number, for example 09171234567.')
      .transform((v) => v.replace(/^0/, '+63')),
    guestEmail: z.email('Enter a valid email address, or leave it empty.').max(254).optional(),
  }),
};

export const guestTokenSchema = { params: z.strictObject({ token: z.string().min(20).max(32) }) };
