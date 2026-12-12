import { AppError } from '../../utils/AppError.js';

export const CATEGORIES = ['promotions', 'geofence', 'orders', 'payments', 'loyalty', 'rewards'];

const toPreferences = (row) => Object.fromEntries(CATEGORIES.map((category) => [category, row ? Boolean(row[category]) : true]));

const toNotification = (row) => ({
  id: row.id,
  category: row.category,
  title: row.title,
  body: row.body,
  data: typeof row.data === 'string' ? JSON.parse(row.data) : row.data,
  isRead: row.read_at !== null,
  createdAt: row.created_at.toISOString(),
});

// Called by the rest of the system when something happens. Pass the open transaction so the notification
// is saved (or not) together with the event itself. The same dedupeKey for the same customer saves nothing a second time.
export async function notify(conn, { userId, category, title, body, data = null, dedupeKey }) {
  const prefs = await conn('notification_preferences').where({ user_id: userId }).first();
  // The record is always kept for the in-app list; a switched-off category only stops the push.
  const pushStatus = prefs && !prefs[category] ? 'skipped' : 'pending';
  try {
    const [id] = await conn('notifications').insert({
      user_id: userId, category, title, body, data: data ? JSON.stringify(data) : null, dedupe_key: dedupeKey, push_status: pushStatus,
    });
    return { created: true, id };
  } catch (error) {
    // Only the unique key means "already sent"; anything else is a real error. A failed statement does not end the transaction.
    if (error.code === 'ER_DUP_ENTRY') return { created: false, id: null };
    throw error;
  }
}

export function createNotificationsService({ db }) {
  return {
    async list(userId, { limit, offset, unreadOnly }) {
      const query = db('notifications').where({ user_id: userId });
      if (unreadOnly) query.whereNull('read_at');
      const rows = await query.orderBy([{ column: 'created_at', order: 'desc' }, { column: 'id', order: 'desc' }]).limit(limit).offset(offset);
      const [{ n }] = await db('notifications').where({ user_id: userId }).whereNull('read_at').count({ n: '*' });
      return { items: rows.map(toNotification), unreadCount: Number(n) };
    },

    async markRead(userId, id) {
      const row = await db('notifications').where({ id, user_id: userId }).first('id');
      if (!row) throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
      await db('notifications').where({ id }).whereNull('read_at').update({ read_at: new Date() });
      return toNotification(await db('notifications').where({ id }).first());
    },

    async markAllRead(userId) {
      const updated = await db('notifications').where({ user_id: userId }).whereNull('read_at').update({ read_at: new Date() });
      return { updated };
    },

    async getPreferences(userId) {
      return toPreferences(await db('notification_preferences').where({ user_id: userId }).first());
    },

    async setPreferences(userId, changes) {
      await db('notification_preferences').insert({ user_id: userId, ...changes }).onConflict('user_id').merge(changes);
      return this.getPreferences(userId);
    },

    // The same token on another account moves to this one: the phone is now used by this customer.
    async registerToken(userId, { token, platform }) {
      await db('push_tokens').insert({ user_id: userId, token, platform, last_seen_at: new Date() })
        .onConflict('token').merge({ user_id: userId, platform, last_seen_at: new Date() });
      return { registered: true };
    },

    async removeToken(userId, token) {
      await db('push_tokens').where({ user_id: userId, token }).del();
      return { removed: true };
    },
  };
}
