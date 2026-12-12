import { z } from 'zod';

const id = z.number().int().positive();

const item = z.strictObject({
  productId: id,
  quantity: z.number().int().min(1).max(20),
  selections: z.array(z.strictObject({
    optionGroupId: id,
    choiceIds: z.array(id).max(30),
  })).max(30).default([]),
});

export const quoteSchema = {
  body: z.strictObject({
    orderType: z.enum(['dine_in', 'takeout']),
    // Leave out (or null) for an immediate order.
    scheduledFor: z.iso.datetime({ offset: true }).nullish(),
    items: z.array(item).min(1).max(30),
  }),
};
