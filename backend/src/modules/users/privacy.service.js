import { recordAudit } from '../audit/audit.service.js';

const view = (row) => ({
  nearbyPromotionsOptIn: Boolean(row.nearby_promotions_opt_in),
  nearbyPromotionsOptInAt: row.nearby_promotions_opt_in_at ? row.nearby_promotions_opt_in_at.toISOString() : null,
  locationPermissionState: row.location_permission_state,
});

// Customers choose these themselves; nothing else can switch them on.
export function createPrivacyService({ db }) {
  const read = (conn, userId) => conn('customer_profiles').where({ user_id: userId }).first();

  return {
    async get(userId) {
      return view(await read(db, userId));
    },

    async update(actor, body, client) {
      return db.transaction(async (trx) => {
        const current = await read(trx, actor.id);
        const fields = {};
        if (body.nearbyPromotionsOptIn !== undefined && body.nearbyPromotionsOptIn !== Boolean(current.nearby_promotions_opt_in)) {
          fields.nearby_promotions_opt_in = body.nearbyPromotionsOptIn;
          fields.nearby_promotions_opt_in_at = body.nearbyPromotionsOptIn ? new Date() : null;
        }
        if (body.locationPermissionState !== undefined) fields.location_permission_state = body.locationPermissionState;
        if (Object.keys(fields).length > 0) {
          await trx('customer_profiles').where({ user_id: actor.id }).update(fields);
          // Consent changes are kept as evidence of what the customer chose and when.
          await recordAudit(trx, {
            actor, action: 'user.privacy_update', entityType: 'user', entityId: actor.id,
            metadata: { nearbyPromotionsOptIn: body.nearbyPromotionsOptIn, locationPermissionState: body.locationPermissionState }, ...client,
          });
        }
        return view(await read(trx, actor.id));
      });
    },
  };
}
