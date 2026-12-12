import { recordAudit } from '../audit/audit.service.js';

const hhmm = (value) => (value ? String(value).slice(0, 5) : null);

export function createSettingsService({ db }) {
  async function read(conn = db) {
    const [settings, hours] = await Promise.all([
      conn('business_settings').where({ id: 1 }).first(),
      conn('operating_hours').orderBy('weekday'),
    ]);
    return {
      businessName: settings.business_name,
      timezone: settings.timezone,
      minLeadMinutes: settings.min_lead_minutes,
      maxDaysAhead: settings.max_days_ahead,
      // null until the owner sets where the shop is.
      location: settings.latitude === null ? null : {
        latitude: Number(settings.latitude), longitude: Number(settings.longitude), radiusMeters: settings.geofence_radius_meters,
      },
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
