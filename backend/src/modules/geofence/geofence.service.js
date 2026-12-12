import { isInsideGeofence } from '../../utils/geo.js';
import { geofenceOffer } from '../notifications/events.js';
import { createDiscountService } from '../promotions/discount.service.js';
import { localDate, isOpenAt } from '../settings/schedule.js';
import { createSettingsService } from '../settings/settings.service.js';

const no = (reason) => ({ eligible: false, reason });

// Decides whether an "entered the geofence" report from the app earns a nearby-offer notification.
// The checks run in the spec's order and the daily slot is used up only when all of them pass.
// Nothing about where the customer is gets saved.
export function createGeofenceService({ db }) {
  return {
    async processEvent(user, point, now = new Date()) {
      // 1. Account: the login already required an active, verified customer account.
      const profile = await db('customer_profiles').where({ user_id: user.id }).first();
      // 2. Marketing consent, kept apart from location permission.
      if (!profile?.nearby_promotions_opt_in) return no('NOT_OPTED_IN');
      // 3. Location permission as the app reports it.
      if (!['foreground', 'background'].includes(profile.location_permission_state)) return no('LOCATION_PERMISSION_OFF');

      const settings = await createSettingsService({ db }).read();
      // 5. The report is checked here, not trusted: the position must really be inside the geofence.
      if (!settings.location) return no('SHOP_LOCATION_NOT_SET');
      if (!isInsideGeofence(settings.location, point)) return no('OUTSIDE_GEOFENCE');
      // 6. Business operating hours, in business time.
      if (!isOpenAt(settings, now)) return no('SHOP_CLOSED');

      // 4. A running nearby campaign this customer's audience can use; the one ending soonest goes first.
      const running = await db('promotions')
        .where({ is_active: true, visibility: 'nearby' }).andWhere('starts_at', '<=', now).andWhere('ends_at', '>', now)
        .orderBy([{ column: 'ends_at' }, { column: 'id' }]);
      const discounts = createDiscountService({ db });
      let promotion = null;
      for (const row of running) {
        if (await discounts.audienceAllows(row, user.id)) { promotion = row; break; }
      }
      if (!promotion) return no('NO_PROMOTION');

      // 7. One per customer per business day. The unique key decides even if two reports arrive together.
      const day = localDate(now, settings.timezone);
      try {
        await db.transaction(async (trx) => {
          await trx('geofence_notifications').insert({ user_id: user.id, local_date: day, promotion_id: promotion.id });
          await geofenceOffer(trx, user.id, day, promotion);
        });
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return no('ALREADY_NOTIFIED_TODAY');
        throw error;
      }
      return { eligible: true, reason: 'QUEUED', promotion: { id: promotion.id, title: promotion.title } };
    },
  };
}
