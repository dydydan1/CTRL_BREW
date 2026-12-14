import { describe, expect, it } from 'vitest';
import { checkScheduledTime, isOpenAt, localTime } from '../src/modules/settings/schedule.js';

const day = (weekday, isOpen, openTime = null, closeTime = null) => ({ weekday, isOpen, openTime, closeTime });
// Mon-Thu 08:00-20:00, Fri 14:00-02:00 (into Saturday), Sat closed, Sun 08:00-20:00.
const settings = {
  timezone: 'Asia/Manila', minLeadMinutes: 30, maxDaysAhead: 7,
  hours: [day(0, true, '08:00', '20:00'), day(1, true, '08:00', '20:00'), day(2, true, '08:00', '20:00'),
    day(3, true, '08:00', '20:00'), day(4, true, '08:00', '20:00'), day(5, true, '14:00', '02:00'), day(6, false)],
};
// Manila is UTC+8, so 2026-12-14 is a Monday; "manila('2026-12-14', '08:00')" is that wall clock time.
const manila = (date, time) => new Date(`${date}T${time}:00+08:00`);

describe('localTime', () => {
  it('converts to the business timezone, not the server timezone', () => {
    expect(localTime(new Date('2026-12-13T16:30:00Z'), 'Asia/Manila')).toEqual({ weekday: 1, minutes: 30 }); // Mon 00:30
  });
});

describe('isOpenAt', () => {
  it('opens at openTime and closes at closeTime exactly', () => {
    expect(isOpenAt(settings, manila('2026-12-14', '07:59'))).toBe(false);
    expect(isOpenAt(settings, manila('2026-12-14', '08:00'))).toBe(true);
    expect(isOpenAt(settings, manila('2026-12-14', '19:59'))).toBe(true);
    expect(isOpenAt(settings, manila('2026-12-14', '20:00'))).toBe(false);
  });

  it('keeps a Friday window open past midnight into Saturday, then closes', () => {
    expect(isOpenAt(settings, manila('2026-12-18', '13:59'))).toBe(false); // Friday before opening
    expect(isOpenAt(settings, manila('2026-12-18', '23:59'))).toBe(true);
    expect(isOpenAt(settings, manila('2026-12-19', '00:00'))).toBe(true); // Saturday early morning
    expect(isOpenAt(settings, manila('2026-12-19', '01:59'))).toBe(true);
    expect(isOpenAt(settings, manila('2026-12-19', '02:00'))).toBe(false);
    expect(isOpenAt(settings, manila('2026-12-19', '12:00'))).toBe(false); // Saturday is closed
  });

  it('does not let an early morning leak from a day that closes the same day', () => {
    expect(isOpenAt(settings, manila('2026-12-15', '01:00'))).toBe(false);
  });
});

describe('checkScheduledTime', () => {
  const now = manila('2026-12-14', '09:00');
  it('accepts an open time inside the allowed range', () => {
    expect(checkScheduledTime(settings, manila('2026-12-14', '12:00'), now)).toBeNull();
  });
  it('enforces the minimum lead time at the boundary', () => {
    expect(checkScheduledTime(settings, manila('2026-12-14', '09:29'), now).code).toBe('SCHEDULE_TOO_SOON');
    expect(checkScheduledTime(settings, manila('2026-12-14', '09:30'), now)).toBeNull();
  });
  it('enforces the maximum days ahead at the boundary', () => {
    expect(checkScheduledTime(settings, manila('2026-12-21', '09:00'), now)).toBeNull();
    expect(checkScheduledTime(settings, manila('2026-12-21', '09:01'), now).code).toBe('SCHEDULE_TOO_FAR');
  });
  it('refuses a time when the shop is closed', () => {
    expect(checkScheduledTime(settings, manila('2026-12-14', '21:00'), now).code).toBe('SHOP_CLOSED');
    expect(checkScheduledTime(settings, manila('2026-12-19', '12:00'), now).code).toBe('SHOP_CLOSED');
  });
});

describe('business timezone', () => {
  const at = (iso) => new Date(iso);

  it('uses the local weekday, which can differ from the UTC weekday', () => {
    // Sunday 17:00 UTC is already Monday 01:00 in Manila.
    expect(localTime(at('2026-12-13T17:00:00Z'), 'Asia/Manila')).toEqual({ weekday: 1, minutes: 60 });
    expect(localTime(at('2026-12-13T17:00:00Z'), 'UTC')).toEqual({ weekday: 0, minutes: 17 * 60 });
  });

  it('moves the opening hours with the timezone instead of the server clock', () => {
    const tokyo = { ...settings, timezone: 'Asia/Tokyo' }; // UTC+9, one hour ahead of Manila
    const instant = manila('2026-12-14', '07:30'); // 08:30 in Tokyo
    expect(isOpenAt(settings, instant)).toBe(false);
    expect(isOpenAt(tokyo, instant)).toBe(true);
    const newYork = { ...settings, timezone: 'America/New_York' }; // UTC-5 in December
    expect(isOpenAt(newYork, new Date('2026-12-14T13:00:00Z'))).toBe(true); // 08:00 in New York
    expect(isOpenAt(newYork, new Date('2026-12-14T12:59:00Z'))).toBe(false);
  });

  it('checks the overnight window and the lead time in the business timezone', () => {
    // Friday 22:00 in Manila is Friday 14:00 UTC; the Friday window runs to 02:00 Saturday Manila time.
    expect(isOpenAt(settings, at('2026-12-18T14:00:00Z'))).toBe(true);
    expect(isOpenAt(settings, at('2026-12-18T17:59:00Z'))).toBe(true); // 01:59 Saturday, Manila
    expect(isOpenAt(settings, at('2026-12-18T18:00:00Z'))).toBe(false); // 02:00 Saturday, Manila
    const now = at('2026-12-18T13:00:00Z');
    expect(checkScheduledTime(settings, at('2026-12-18T17:30:00Z'), now)).toBeNull();
    expect(checkScheduledTime(settings, at('2026-12-18T18:30:00Z'), now).code).toBe('SHOP_CLOSED');
  });

  it('handles a window that closes exactly at midnight', () => {
    const lateShop = { ...settings, hours: settings.hours.map((h) => (h.weekday === 1 ? day(1, true, '18:00', '00:00') : h)) };
    expect(isOpenAt(lateShop, manila('2026-12-14', '23:59'))).toBe(true);
    expect(isOpenAt(lateShop, manila('2026-12-15', '00:00'))).toBe(false);
  });
});

describe('special days (holidays and special hours)', () => {
  const withDays = (...specialDays) => ({ ...settings, specialDays });
  const closed = (date) => ({ date, isOpen: false, openTime: null, closeTime: null, reason: 'Holiday' });

  it('a closed date shuts the shop all day, and other days are unchanged', () => {
    const s = withDays(closed('2026-12-15')); // Tuesday
    expect(isOpenAt(s, manila('2026-12-15', '12:00'))).toBe(false);
    expect(isOpenAt(s, manila('2026-12-14', '12:00'))).toBe(true);
    expect(isOpenAt(s, manila('2026-12-16', '12:00'))).toBe(true);
    expect(checkScheduledTime(s, manila('2026-12-15', '12:00'), manila('2026-12-14', '08:00'))?.code).toBe('SHOP_CLOSED');
  });

  it('special hours replace that date only', () => {
    const s = withDays({ date: '2026-12-15', isOpen: true, openTime: '10:00', closeTime: '14:00', reason: 'Half day' });
    expect(isOpenAt(s, manila('2026-12-15', '09:59'))).toBe(false);
    expect(isOpenAt(s, manila('2026-12-15', '10:00'))).toBe(true);
    expect(isOpenAt(s, manila('2026-12-15', '14:00'))).toBe(false);
    expect(isOpenAt(s, manila('2026-12-15', '19:00'))).toBe(false); // normal hours would be open
  });

  it('a special day can open a normally closed Saturday', () => {
    const s = withDays({ date: '2026-12-19', isOpen: true, openTime: '09:00', closeTime: '12:00', reason: 'Event' });
    expect(isOpenAt(s, manila('2026-12-19', '10:00'))).toBe(true);
  });

  it('closing a date cancels the previous night\'s spill only for that date\'s own window, not yesterday\'s late hours', () => {
    // Friday 14:00-02:00 spills into Saturday 00:00-02:00. Closing Saturday does not cut that spill.
    expect(isOpenAt(withDays(closed('2026-12-19')), manila('2026-12-19', '01:00'))).toBe(true);
    // Closing Friday removes Friday's window, so the spill into Saturday goes with it.
    expect(isOpenAt(withDays(closed('2026-12-18')), manila('2026-12-19', '01:00'))).toBe(false);
    expect(isOpenAt(withDays(closed('2026-12-18')), manila('2026-12-18', '20:00'))).toBe(false);
  });
});
