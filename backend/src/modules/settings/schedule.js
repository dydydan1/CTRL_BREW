// Pure schedule rules: no database. `settings` is the object returned by settingsService.read().
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// The weekday (0 = Sunday) and minutes since midnight at `date` in the business timezone.
export function localTime(date, timezone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(date).map((p) => [p.type, p.value]),
  );
  return { weekday: WEEKDAYS.indexOf(parts.weekday), minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

// The window that applies on a calendar date: a special day replaces that weekday's normal hours.
function windowOn(settings, dateStr, weekday) {
  return (settings.specialDays ?? []).find((d) => d.date === dateStr) ?? settings.hours.find((h) => h.weekday === weekday);
}

const previousDate = (dateStr) => new Date(Date.parse(`${dateStr}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

// Open from openTime (inclusive) to closeTime (exclusive). A window that closes after midnight
// belongs to the day it opens, so early morning minutes are checked against yesterday's window too.
// A special day (holiday or special hours) replaces the weekly window of its date only.
export function isOpenAt(settings, date) {
  const { weekday, minutes } = localTime(date, settings.timezone);
  const dateStr = localDate(date, settings.timezone);
  const today = windowOn(settings, dateStr, weekday);
  const yesterday = windowOn(settings, previousDate(dateStr), (weekday + 6) % 7);

  if (today.isOpen) {
    const open = toMinutes(today.openTime);
    const close = toMinutes(today.closeTime);
    if (minutes >= open && (close > open ? minutes < close : true)) return true;
  }
  if (yesterday.isOpen) {
    const open = toMinutes(yesterday.openTime);
    const close = toMinutes(yesterday.closeTime);
    if (close < open && minutes < close) return true;
  }
  return false;
}

// Returns null when a scheduled time is allowed, otherwise { code, message }.
export function checkScheduledTime(settings, requested, now = new Date()) {
  if (requested < new Date(now.getTime() + settings.minLeadMinutes * 60_000)) {
    return { code: 'SCHEDULE_TOO_SOON', message: `Choose a time at least ${settings.minLeadMinutes} minutes from now.` };
  }
  if (requested > new Date(now.getTime() + settings.maxDaysAhead * 86_400_000)) {
    return { code: 'SCHEDULE_TOO_FAR', message: `Choose a time within the next ${settings.maxDaysAhead} days.` };
  }
  if (!isOpenAt(settings, requested)) {
    return { code: 'SHOP_CLOSED', message: 'The shop is closed at that time.' };
  }
  return null;
}

// The calendar date (YYYY-MM-DD) at `date` in the business timezone.
export const localDate = (date, timezone) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(date);
