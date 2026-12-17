import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { localDate } from './schedule.js';
import { philippineHolidays } from './holidays.js';

const hhmm = (value) => (value ? String(value).slice(0, 5) : null);

export function createSettingsService({ db }) {
  async function read(conn = db) {
    const [settings, hours] = await Promise.all([
      conn('business_settings').where({ id: 1 }).first(),
      conn('operating_hours').orderBy('weekday'),
    ]);
    // From yesterday on: yesterday's window can still be open after midnight.
    const yesterday = localDate(new Date(Date.now() - 86_400_000), settings.timezone);
    const days = await conn('special_days').where('day', '>=', yesterday).orderBy('day')
      .select(conn.raw("DATE_FORMAT(day, '%Y-%m-%d') AS date"), 'is_open', 'open_time', 'close_time', 'reason');
    return {
      businessName: settings.business_name,
      timezone: settings.timezone,
      minLeadMinutes: settings.min_lead_minutes,
      maxDaysAhead: settings.max_days_ahead,
      // null until the owner sets where the shop is.
      location: settings.latitude === null ? null : {
        latitude: Number(settings.latitude), longitude: Number(settings.longitude), radiusMeters: settings.geofence_radius_meters,
      },
      specialDays: days.map((row) => ({
        date: row.date, isOpen: Boolean(row.is_open), openTime: hhmm(row.open_time), closeTime: hhmm(row.close_time), reason: row.reason,
      })),
      hours: hours.map((row) => ({
        weekday: row.weekday, isOpen: Boolean(row.is_open), openTime: hhmm(row.open_time), closeTime: hhmm(row.close_time),
      })),
    };
  }

  return {
    read,

    async update(actor, body, client) {
      const columns = {
        business_name: body.businessName, timezone: body.timezone,
        min_lead_minutes: body.minLeadMinutes, max_days_ahead: body.maxDaysAhead,
      };
      Object.keys(columns).forEach((key) => columns[key] === undefined && delete columns[key]);
      return db.transaction(async (trx) => {
        await trx('business_settings').where({ id: 1 }).update(columns);
        await recordAudit(trx, { actor, action: 'settings.update', entityType: 'business_settings', entityId: 1, metadata: body, ...client });
        return read(trx);
      });
    },

    async setLocation(actor, body, client) {
      return db.transaction(async (trx) => {
        await trx('business_settings').where({ id: 1 }).update({
          latitude: body.latitude, longitude: body.longitude,
          ...(body.radiusMeters !== undefined ? { geofence_radius_meters: body.radiusMeters } : {}),
        });
        await recordAudit(trx, { actor, action: 'settings.location_update', entityType: 'business_settings', entityId: 1, metadata: body, ...client });
        return read(trx);
      });
    },

    // Adds or replaces the special day for one date (today or later).
    async setSpecialDay(actor, date, body, client) {
      return db.transaction(async (trx) => {
        const { timezone } = await trx('business_settings').where({ id: 1 }).first('timezone');
        if (date < localDate(new Date(), timezone)) throw new AppError(400, 'DATE_IN_PAST', 'Choose today or a later date.');
        const row = {
          is_open: body.isOpen, open_time: body.isOpen ? body.openTime : null, close_time: body.isOpen ? body.closeTime : null,
          reason: body.reason, created_by: actor.id,
        };
        await trx('special_days').insert({ day: date, ...row }).onConflict('day').merge();
        await recordAudit(trx, { actor, action: 'settings.special_day_set', entityType: 'special_day', entityId: date, metadata: { date, ...body }, ...client });
        return read(trx);
      });
    },

    // Closes the shop on each Philippine holiday of the year. Never overwrites a date the owner already set; skips past dates.
    async importHolidays(actor, year, client) {
      return db.transaction(async (trx) => {
        const { timezone } = await trx('business_settings').where({ id: 1 }).first('timezone');
        const today = localDate(new Date(), timezone);
        const existing = new Set((await trx('special_days').select(trx.raw("DATE_FORMAT(day, '%Y-%m-%d') AS date"))).map((r) => r.date));
        const added = []; let skippedExisting = 0; let skippedPast = 0;
        for (const h of philippineHolidays(year)) {
          if (h.date < today) skippedPast += 1;
          else if (existing.has(h.date)) skippedExisting += 1;
          else { await trx('special_days').insert({ day: h.date, is_open: false, reason: h.reason, created_by: actor.id }); added.push(h); }
        }
        await recordAudit(trx, { actor, action: 'settings.holidays_import', entityType: 'special_day', metadata: { year, added: added.length, skippedExisting, skippedPast }, ...client });
        return { year, added, skippedExisting, skippedPast, ...(await read(trx)) };
      });
    },

    async removeSpecialDay(actor, date, client) {
      return db.transaction(async (trx) => {
        const removed = await trx('special_days').where({ day: date }).del();
        if (!removed) throw new AppError(404, 'SPECIAL_DAY_NOT_FOUND', 'There is no special day on that date.');
        await recordAudit(trx, { actor, action: 'settings.special_day_remove', entityType: 'special_day', entityId: date, metadata: { date }, ...client });
        return read(trx);
      });
    },

    async setHours(actor, days, client) {
      return db.transaction(async (trx) => {
        for (const d of days) {
          await trx('operating_hours').where({ weekday: d.weekday }).update({
            is_open: d.isOpen, open_time: d.isOpen ? d.openTime : null, close_time: d.isOpen ? d.closeTime : null,
          });
        }
        await recordAudit(trx, { actor, action: 'settings.hours_update', entityType: 'operating_hours', metadata: { days }, ...client });
        return read(trx);
      });
    },
  };
}
