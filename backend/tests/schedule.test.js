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
