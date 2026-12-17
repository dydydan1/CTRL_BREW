import { z } from 'zod';

const timezone = z.string().refine((value) => Intl.supportedValuesOf('timeZone').includes(value), 'Unknown timezone.');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM.');

export const updateSettingsSchema = {
  body: z.strictObject({
    businessName: z.string().trim().min(1).max(100),
    timezone,
    minLeadMinutes: z.number().int().min(0).max(1440),
    maxDaysAhead: z.number().int().min(0).max(60),
  }).partial().refine((body) => Object.keys(body).length > 0, 'Send at least one field.'),
};

const day = z.strictObject({
  weekday: z.number().int().min(0).max(6),
  isOpen: z.boolean(),
  openTime: time.nullable().optional(),
  closeTime: time.nullable().optional(),
}).superRefine((value, ctx) => {
  if (!value.isOpen) return;
  if (!value.openTime || !value.closeTime) ctx.addIssue({ code: 'custom', message: 'An open day needs openTime and closeTime.' });
  // A closeTime earlier than openTime means it closes after midnight, on the next day.
  else if (value.closeTime === value.openTime) ctx.addIssue({ code: 'custom', message: 'closeTime must differ from openTime.' });
});

// The whole week at once, so the stored hours can never be half-updated.
export const setHoursSchema = {
  body: z.strictObject({
    days: z.array(day).length(7).refine((days) => new Set(days.map((d) => d.weekday)).size === 7, 'Send each weekday 0-6 exactly once.'),
  }),
};

// radiusMeters is left out to keep the current one (200 m to start with, the confirmed rule).
export const setLocationSchema = {
  body: z.strictObject({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    radiusMeters: z.number().int().min(50).max(1000).optional(),
  }),
};

// A date in YYYY-MM-DD form that really exists.
const dateParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
  .refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); }, 'That date does not exist.');

export const specialDayParams = z.strictObject({ date: dateParam });

// isOpen false = closed all day (holiday). isOpen true = special hours for that date only.
export const setSpecialDaySchema = {
  params: specialDayParams,
  body: z.strictObject({
    isOpen: z.boolean(),
    openTime: time.nullable().optional(),
    closeTime: time.nullable().optional(),
    reason: z.string().trim().min(1, 'Say why, for example "Christmas Day".').max(255),
  }).superRefine((value, ctx) => {
    if (!value.isOpen) return;
    if (!value.openTime || !value.closeTime) ctx.addIssue({ code: 'custom', message: 'Special hours need openTime and closeTime.' });
    else if (value.closeTime === value.openTime) ctx.addIssue({ code: 'custom', message: 'closeTime must differ from openTime.' });
  }),
};

export const removeSpecialDaySchema = { params: specialDayParams };

// This year or next only, so a typo cannot fill the calendar with far-off dates.
export const importHolidaysSchema = {
  body: z.strictObject({ year: z.number().int().min(new Date().getFullYear()).max(new Date().getFullYear() + 1) }),
};
