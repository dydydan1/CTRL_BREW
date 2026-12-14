// Reports use Philippine calendar days (UTC+8, no daylight saving). Dates arrive as YYYY-MM-DD, both days included.
const DAY_MS = 24 * 3600 * 1000;
export const MAX_RANGE_DAYS = 366;
const OFFSET_MS = 8 * 3600 * 1000;

export const manilaDate = (instant) => new Date(instant.getTime() + OFFSET_MS).toISOString().slice(0, 10);
const addDays = (date, days) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

// Returns the UTC instants that bound the range (start inclusive, end exclusive) and the day count.
export function toRange({ from, to }, now = new Date()) {
  const last = to ?? manilaDate(now);
  const first = from ?? addDays(last, -29);
  const days = (new Date(`${last}T00:00:00Z`) - new Date(`${first}T00:00:00Z`)) / DAY_MS + 1;
  return {
    from: first, to: last, days,
    start: new Date(`${first}T00:00:00+08:00`),
    end: new Date(`${addDays(last, 1)}T00:00:00+08:00`),
  };
}

// The first day of the week (Monday) or month a date falls in.
export function periodKey(date, interval) {
  if (interval === 'day') return date;
  if (interval === 'month') return `${date.slice(0, 7)}-01`;
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
}

// Every period the range touches, so a quiet day shows as zero instead of being missing.
export function periodsIn({ from, days }, interval) {
  const keys = new Set();
  for (let i = 0; i < days; i += 1) keys.add(periodKey(addDays(from, i), interval));
  return [...keys];
}
