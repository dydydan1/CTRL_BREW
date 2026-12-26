import { logger } from '../config/logger.js';

export const GUEST_DATA_DAYS = 90;

// Erases what identifies a QR-code guest once it is older than 90 days. Orders and totals stay.
export async function eraseOldGuestData(db, now = new Date()) {
  const cutoff = new Date(now.getTime() - GUEST_DATA_DAYS * 86_400_000);
  return db.transaction(async (trx) => {
    const guestIds = trx('guest_profiles').select('user_id');
    const orders = await trx('orders')
      .whereIn('user_id', guestIds).andWhere('created_at', '<', cutoff).andWhereNot('customer_name', 'Guest')
      .update({ customer_name: 'Guest', guest_token: null, guest_email: null });

    // The person is erased only when they have not ordered since. The row stays, so their orders still count as a guest's.
    const idle = await trx('guest_profiles as g')
      .where('g.created_at', '<', cutoff).andWhereNot('g.phone_number', 'like', 'erased-%')
      .whereNotExists((q) => q.from('orders as o').whereRaw('o.user_id = g.user_id').andWhere('o.created_at', '>=', cutoff))
      .pluck('g.user_id');
    for (const id of idle) {
      await trx('guest_profiles').where({ user_id: id }).update({ phone_number: `erased-${id}` });
      await trx('users').where({ id }).update({ full_name: 'Guest' });
    }
    return { orders, guests: idle.length };
  });
}

// Runs inside the server process: once at start, then daily.
export function startGuestEraseWorker({ db, everyMs = 86_400_000 }) {
  const run = async () => {
    try {
      const done = await eraseOldGuestData(db);
      if (done.orders || done.guests) logger.info(done, 'Erased old guest details');
    } catch (error) {
      logger.error({ err: error.message }, 'Guest erase worker failed');
    }
  };
  run();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
