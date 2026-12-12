import { z } from 'zod';
import { idParams } from './categories.schemas.js';

const name = z.string().trim().min(1, 'Enter a name.').max(60, 'Names are at most 60 characters.');
const sortOrder = z.number().int().min(0).max(10_000);
const surcharge = z.number().int('Enter the charge in whole centavos, e.g. 1500 for PHP 15.00.').min(0).max(1_000_000);
const nonEmpty = (body) => Object.keys(body).length > 0;

const groupFields = {
  name,
  selectionType: z.enum(['single', 'multiple']),
  isRequired: z.boolean(),
  minSelect: z.number().int().min(0).max(20),
  maxSelect: z.number().int().min(1).max(20).nullable(),
};

export const createGroupSchema = {
  body: z.strictObject({
    name: groupFields.name,
    selectionType: groupFields.selectionType,
    isRequired: groupFields.isRequired.optional(),
    minSelect: groupFields.minSelect.optional(),
    maxSelect: groupFields.maxSelect.optional(),
  }),
};

export const updateGroupSchema = {
  params: idParams,
  body: z.strictObject({
    name: groupFields.name.optional(),
    selectionType: groupFields.selectionType.optional(),
    isRequired: groupFields.isRequired.optional(),
    minSelect: groupFields.minSelect.optional(),
    maxSelect: groupFields.maxSelect.optional(),
  }).refine(nonEmpty, 'Send at least one field to change.'),
};

export const createChoiceSchema = {
  params: idParams,
  body: z.strictObject({
    name,
    priceDeltaCentavos: surcharge.optional(),
    isAvailable: z.boolean().optional(),
    sortOrder: sortOrder.optional(),
  }),
};

export const updateChoiceSchema = {
  params: idParams,
  body: z.strictObject({
    name: name.optional(),
    priceDeltaCentavos: surcharge.optional(),
    isAvailable: z.boolean().optional(),
    sortOrder: sortOrder.optional(),
  }).refine(nonEmpty, 'Send at least one field to change.'),
};

export const setProductOptionGroupsSchema = {
  params: idParams,
  body: z.strictObject({
    optionGroupIds: z.array(z.number().int().positive()).max(20)
      .refine((ids) => new Set(ids).size === ids.length, 'Each option group can be listed once.'),
  }),
};
