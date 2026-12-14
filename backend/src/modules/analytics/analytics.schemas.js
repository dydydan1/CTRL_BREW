import { z } from 'zod';
import { MAX_RANGE_DAYS, toRange } from './range.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), 'Not a real date.');

const withRange = (shape = {}) => z.strictObject({ from: day.optional(), to: day.optional(), ...shape })
  .superRefine((query, ctx) => {
    const { days } = toRange(query);
    if (days < 1) ctx.addIssue({ code: 'custom', message: '"from" must not be after "to".', path: ['from'] });
    else if (days > MAX_RANGE_DAYS) ctx.addIssue({ code: 'custom', message: `Choose at most ${MAX_RANGE_DAYS} days.`, path: ['from'] });
  });

export const rangeSchema = { query: withRange() };
export const revenueSchema = { query: withRange({ interval: z.enum(['day', 'week', 'month']).default('day') }) };
export const productsSchema = { query: withRange({ limit: z.coerce.number().int().min(1).max(50).default(10) }) };
