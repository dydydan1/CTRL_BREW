// Philippine holidays whose date can be worked out from the year alone.
// Not included: Eid'l Fitr and Eid'l Adha (proclaimed yearly) and any one-off proclamation; the owner adds those by hand.
function easterSunday(year) { // Anonymous Gregorian algorithm
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}
const iso = (d) => d.toISOString().slice(0, 10);
const shift = (d, days) => new Date(d.getTime() + days * 86_400_000);

export function philippineHolidays(year) {
  const easter = easterSunday(year);
  const august = new Date(Date.UTC(year, 7, 31));
  const lastMonday = shift(august, -((august.getUTCDay() + 6) % 7));
  const fixed = [
    ['01-01', "New Year's Day"], ['04-09', 'Araw ng Kagitingan'], ['05-01', 'Labor Day'], ['06-12', 'Independence Day'],
    ['08-21', 'Ninoy Aquino Day'], ['11-01', "All Saints' Day"], ['11-30', 'Bonifacio Day'],
    ['12-08', 'Feast of the Immaculate Conception'], ['12-25', 'Christmas Day'], ['12-30', 'Rizal Day'], ['12-31', 'Last Day of the Year'],
  ].map(([md, reason]) => ({ date: `${year}-${md}`, reason }));
  return [
    ...fixed,
    { date: iso(shift(easter, -3)), reason: 'Maundy Thursday' },
    { date: iso(shift(easter, -2)), reason: 'Good Friday' },
    { date: iso(shift(easter, -1)), reason: 'Black Saturday' },
    { date: iso(lastMonday), reason: 'National Heroes Day' },
  ].sort((x, y) => x.date.localeCompare(y.date));
}
