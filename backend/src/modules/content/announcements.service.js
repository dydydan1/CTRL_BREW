import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';

const CHUNK = 500;
const SYSTEM = { id: null, role: 'system' };

const iso = (date) => (date ? date.toISOString() : null);
const toPublic = (row) => ({
  id: row.id, title: row.title, body: row.body, kind: row.kind, imageUrl: row.image_url, publishedAt: iso(row.published_at),
});
const toAnnouncement = (row) => ({
  ...toPublic(row),
  status: row.status,
  publishAt: iso(row.publish_at),
  sendPush: Boolean(row.send_push),
  pushSentAt: iso(row.push_sent_at),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});
const preview = (text) => (text.length > 200 ? `${text.slice(0, 197)}...` : text);

export function createAnnouncementsService({ db, now = () => new Date() }) {
  async function mustFind(conn, id, forUpdate = false) {
    const query = conn('announcements').where({ id });
    const row = await (forUpdate ? query.forUpdate() : query).first();
    if (!row) throw new AppError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Announcement not found.');
    return row;
  }

  // One in-app record per active customer, in the promotions category. A customer who switched that category off keeps the
  // record but gets no push. The unique key makes a repeat harmless.
  async function sendPush(trx, row) {
    const customers = await trx('users as u').join('roles as r', 'r.id', 'u.role_id')
      .leftJoin('notification_preferences as np', 'np.user_id', 'u.id')
      .where({ 'r.code': 'customer', 'u.status': 'active' }).select('u.id', 'np.promotions');
    for (let i = 0; i < customers.length; i += CHUNK) {
      const rows = customers.slice(i, i + CHUNK).map((c) => ({
        user_id: c.id, category: 'promotions', title: row.title, body: preview(row.body),
        data: JSON.stringify({ type: 'announcement', announcementId: row.id }),
        dedupe_key: `announcement:${row.id}`, push_status: c.promotions === 0 || c.promotions === false ? 'skipped' : 'pending',
      }));
      await trx('notifications').insert(rows).onConflict(['user_id', 'dedupe_key']).ignore();
    }
    await trx('announcements').where({ id: row.id }).update({ push_sent_at: trx.fn.now(3) });
  }

  // Moves an announcement to published. The WHERE on the allowed states means two callers (owner and the scheduler) publish it once.
  async function publish(actor, id, from, client = {}) {
    await db.transaction(async (trx) => {
      const row = await mustFind(trx, id, true);
      if (!from.includes(row.status)) {
        throw new AppError(409, 'INVALID_ANNOUNCEMENT_STATE', `This announcement is ${row.status}, so it cannot be published.`);
      }
      await trx('announcements').where({ id }).update({
        status: 'published', published_at: row.published_at ?? trx.fn.now(3), publish_at: null,
      });
      if (row.send_push && !row.push_sent_at) await sendPush(trx, row);
      await recordAudit(trx, { actor, action: 'announcement.publish', entityType: 'announcement', entityId: id, metadata: { push: Boolean(row.send_push) }, ...client });
    });
  }

  return {
    async listPublic({ kind, limit, offset }) {
      const query = db('announcements').where({ status: 'published' });
      if (kind) query.where({ kind });
      const [{ n }] = await query.clone().count({ n: '*' });
      const rows = await query.orderBy([{ column: 'published_at', order: 'desc' }, { column: 'id', order: 'desc' }]).limit(limit).offset(offset);
      return { items: rows.map(toPublic), total: Number(n) };
    },

    async getPublic(id) {
      const row = await db('announcements').where({ id, status: 'published' }).first();
      if (!row) throw new AppError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Announcement not found.');
      return toPublic(row);
    },

    async listAll({ status, limit, offset }) {
      const query = db('announcements');
      if (status) query.where({ status });
      const [{ n }] = await query.clone().count({ n: '*' });
      const rows = await query.orderBy('id', 'desc').limit(limit).offset(offset);
      return { items: rows.map(toAnnouncement), total: Number(n) };
    },

    // A publish time in the future makes it scheduled; none keeps it a draft until the owner publishes.
    async create(actor, { title, body, kind, imageUrl = null, sendPush: push = false, publishAt = null, publishNow = false }, client) {
      const at = publishAt ? new Date(publishAt) : null;
      if (at && at <= now()) throw new AppError(422, 'PUBLISH_TIME_PAST', 'Choose a publish time in the future, or publish it now.');
      const id = await db.transaction(async (trx) => {
        const [newId] = await trx('announcements').insert({
          title, body, kind, image_url: imageUrl, send_push: push, publish_at: at, status: at ? 'scheduled' : 'draft',
        });
        await recordAudit(trx, { actor, action: 'announcement.create', entityType: 'announcement', entityId: newId, metadata: { scheduled: Boolean(at) }, ...client });
        return newId;
      });
      if (publishNow) await publish(actor, id, ['draft'], client);
      return toAnnouncement(await mustFind(db, id));
    },

    // The push choice and schedule can change only until it is published; the text can always be corrected.
    async update(actor, id, changes, client) {
      return db.transaction(async (trx) => {
        const row = await mustFind(trx, id, true);
        const live = row.status === 'published';
        if (live && (changes.sendPush !== undefined || changes.publishAt !== undefined)) {
          throw new AppError(409, 'ANNOUNCEMENT_PUBLISHED', 'This announcement is already published, so its push and schedule cannot change.');
        }
        const fields = {
          ...(changes.title !== undefined ? { title: changes.title } : {}),
          ...(changes.body !== undefined ? { body: changes.body } : {}),
          ...(changes.kind !== undefined ? { kind: changes.kind } : {}),
          ...(changes.imageUrl !== undefined ? { image_url: changes.imageUrl } : {}),
          ...(changes.sendPush !== undefined ? { send_push: changes.sendPush } : {}),
        };
        if (changes.publishAt !== undefined) {
          const at = changes.publishAt ? new Date(changes.publishAt) : null;
          if (at && at <= now()) throw new AppError(422, 'PUBLISH_TIME_PAST', 'Choose a publish time in the future, or publish it now.');
          fields.publish_at = at;
          if (row.status === 'draft' || row.status === 'scheduled') fields.status = at ? 'scheduled' : 'draft';
        }
        if (Object.keys(fields).length > 0) await trx('announcements').where({ id }).update(fields);
        await recordAudit(trx, { actor, action: 'announcement.update', entityType: 'announcement', entityId: id, metadata: { fields: Object.keys(changes) }, ...client });
        return toAnnouncement(await mustFind(trx, id));
      });
    },

    async publishNow(actor, id, client) {
      await publish(actor, id, ['draft', 'scheduled', 'unpublished'], client);
      return toAnnouncement(await mustFind(db, id));
    },

    async unpublish(actor, id, client) {
      await db.transaction(async (trx) => {
        const row = await mustFind(trx, id, true);
        if (row.status !== 'published') throw new AppError(409, 'INVALID_ANNOUNCEMENT_STATE', 'Only a published announcement can be unpublished.');
        await trx('announcements').where({ id }).update({ status: 'unpublished' });
        await recordAudit(trx, { actor, action: 'announcement.unpublish', entityType: 'announcement', entityId: id, metadata: {}, ...client });
      });
      return toAnnouncement(await mustFind(db, id));
    },

    // Run by the scheduler. One failing announcement does not stop the others.
    async publishDue() {
      const due = await db('announcements').where({ status: 'scheduled' }).where('publish_at', '<=', now()).pluck('id');
      const published = [];
      for (const id of due) {
        try {
          await publish(SYSTEM, id, ['scheduled']);
          published.push(id);
        } catch (error) {
          if (error.code !== 'INVALID_ANNOUNCEMENT_STATE') throw error;
        }
      }
      return published;
    },
  };
}
