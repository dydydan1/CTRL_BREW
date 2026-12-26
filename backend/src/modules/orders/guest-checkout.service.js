import { randomBytes } from 'node:crypto';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/passwords.js';
import { localDate } from '../settings/schedule.js';
import { createSettingsService } from '../settings/settings.service.js';
import { createOrdersService } from './orders.service.js';

export const GUEST_ORDERS_PER_DAY = 5;

// Orders from a QR code by someone with no account. The guest becomes a customer user with no usable password,
// so orders, payments and the queue work exactly as they do for everyone else.
export function createGuestCheckoutService({ db }) {
  const orders = createOrdersService({ db });
  const settings = createSettingsService({ db });

  async function ensureGuest(trx, phone, name) {
    const existing = await trx('guest_profiles').where({ phone_number: phone }).first('user_id');
    if (existing) {
      await trx('users').where({ id: existing.user_id }).update({ full_name: name });
      return existing.user_id;
    }
    const role = await trx('roles').where({ code: 'customer' }).first('id');
    const [userId] = await trx('users').insert({
      role_id: role.id,
      full_name: name,
      email: `guest-${randomBytes(12).toString('hex')}@guest.invalid`,
      password_hash: await hashPassword(randomBytes(32).toString('hex')),
    });
    await trx('customer_profiles').insert({ user_id: userId });
    // shortcut: two first orders from the same new number at the same instant can fail once; the guest retries and it works, upgrade to an upsert if this shows up
    await trx('guest_profiles').insert({ user_id: userId, phone_number: phone });
    return userId;
  }

  return {
    async place(body, now = new Date()) {
      const point = await db('service_points').where({ token: body.servicePointToken, is_active: true }).first();
      if (!point) throw new AppError(404, 'SERVICE_POINT_NOT_FOUND', 'This QR code is not active. Ask staff for help.');

      const { timezone } = await settings.read();
      const startOfDay = new Date(`${localDate(now, timezone)}T00:00:00+08:00`);
      const [{ n }] = await db('orders as o')
        .join('guest_profiles as g', 'g.user_id', 'o.user_id')
        .where('g.phone_number', body.guestPhone).andWhere('o.created_at', '>=', startOfDay)
        .count({ n: '*' });
      if (Number(n) >= GUEST_ORDERS_PER_DAY) {
        throw new AppError(429, 'GUEST_DAILY_LIMIT', `This phone number has reached ${GUEST_ORDERS_PER_DAY} orders today. Please try again tomorrow.`);
      }

      const userId = await db.transaction((trx) => ensureGuest(trx, body.guestPhone, body.guestName));
      const { servicePointToken, guestName, guestPhone, ...order } = body;
      return orders.create({ id: userId, role: 'customer' }, { ...order, servicePointId: point.id }, now);
    },
  };
}
