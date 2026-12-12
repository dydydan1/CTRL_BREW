import { logger } from '../../config/logger.js';
import { MAX_MESSAGES_PER_REQUEST, MAX_RECEIPTS_PER_REQUEST } from '../../services/expoPush.js';

const MAX_ATTEMPTS = 5;
const RECEIPT_AFTER_MS = 15 * 60_000; // Expo: check about 15 minutes after sending.
const RECEIPT_GIVE_UP_MS = 24 * 3600_000; // Expo keeps receipts for 24 hours.

const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const parse = (data) => (typeof data === 'string' ? JSON.parse(data) : data);

// Sends the notifications waiting in the table. Safe to run from several servers at once: rows are locked while being sent.
export function createPushService({ db, expo }) {
  return {
    async dispatchPending(limit = 100) {
      return db.transaction(async (trx) => {
        const rows = await trx('notifications').where({ push_status: 'pending' }).orderBy('id').limit(limit).forUpdate().skipLocked();
        if (rows.length === 0) return { sent: 0, skipped: 0, failed: 0, retry: 0 };

        const tokens = await trx('push_tokens').whereIn('user_id', rows.map((r) => r.user_id));
        const messages = []; // one per phone
        const noPhone = [];
        for (const row of rows) {
          const phones = tokens.filter((t) => t.user_id === row.user_id);
          if (phones.length === 0) { noPhone.push(row.id); continue; }
          for (const phone of phones) {
            messages.push({
              notificationId: row.id,
              token: phone.token,
              body: {
                to: phone.token, title: row.title, body: row.body, sound: 'default',
                data: { ...(parse(row.data) ?? {}), notificationId: row.id, category: row.category },
              },
            });
          }
        }
        if (noPhone.length) await trx('notifications').whereIn('id', noPhone).update({ push_status: 'skipped' });

        const okFor = new Set(); // notifications with at least one accepted push
        const triedFor = new Set(); // notifications whose request got an answer
        const requestFailedFor = new Set();
        for (const group of chunk(messages, MAX_MESSAGES_PER_REQUEST)) {
          let tickets;
          try {
            tickets = await expo.send(group.map((m) => m.body));
          } catch (error) {
            logger.error({ err: error.message }, 'Push batch failed, will retry');
            group.forEach((m) => requestFailedFor.add(m.notificationId));
            continue;
          }
          for (const [i, ticket] of tickets.entries()) {
            const { notificationId, token } = group[i];
            triedFor.add(notificationId);
            if (ticket.status === 'ok') {
              okFor.add(notificationId);
              await trx('push_tickets').insert({ notification_id: notificationId, token, expo_ticket_id: ticket.id });
            } else if (ticket.details?.error === 'DeviceNotRegistered') {
              // Expo: stop sending to a token that is no longer registered.
              await trx('push_tickets').where({ token }).whereNull('receipt_checked_at').update({ receipt_checked_at: new Date() });
              await trx('push_tokens').where({ token }).del();
            } else {
              logger.warn({ notificationId, error: ticket.details?.error ?? 'unknown' }, 'Expo refused a push');
            }
          }
        }

        let sent = 0; let failed = 0; let retry = 0;
        for (const id of new Set(messages.map((m) => m.notificationId))) {
          if (okFor.has(id)) { await trx('notifications').where({ id }).update({ push_status: 'sent' }); sent += 1; continue; }
          const row = rows.find((r) => r.id === id);
          // Expo never answered (network or server error): try again a few times. Expo answered "no": give up.
          if (requestFailedFor.has(id) && !triedFor.has(id) && row.push_attempts + 1 < MAX_ATTEMPTS) {
            await trx('notifications').where({ id }).increment('push_attempts', 1);
            retry += 1;
          } else {
            await trx('notifications').where({ id }).update({ push_status: 'failed', push_attempts: row.push_attempts + 1 });
            failed += 1;
          }
        }
        return { sent, skipped: noPhone.length, failed, retry };
      });
    },

    // Receipts show phones that Apple or Google say cannot receive pushes any more; those tokens are removed.
    async checkReceipts(now = new Date()) {
      const due = await db('push_tickets').whereNull('receipt_checked_at')
        .andWhere('created_at', '<=', new Date(now - RECEIPT_AFTER_MS)).orderBy('id').limit(MAX_RECEIPTS_PER_REQUEST);
      if (due.length === 0) return { checked: 0, removedTokens: 0 };

      let receipts;
      try {
        receipts = await expo.getReceipts(due.map((t) => t.expo_ticket_id));
      } catch (error) {
        logger.error({ err: error.message }, 'Receipt check failed, will retry');
        return { checked: 0, removedTokens: 0 };
      }
      let removedTokens = 0;
      for (const ticket of due) {
        const receipt = receipts[ticket.expo_ticket_id];
        const expired = now - ticket.created_at > RECEIPT_GIVE_UP_MS;
        if (!receipt && !expired) continue; // not ready yet
        if (receipt?.status === 'error') {
          if (receipt.details?.error === 'DeviceNotRegistered') removedTokens += await db('push_tokens').where({ token: ticket.token }).del();
          else logger.warn({ error: receipt.details?.error ?? 'unknown' }, 'Expo receipt reported an error');
        }
        await db('push_tickets').where({ id: ticket.id }).update({ receipt_checked_at: now });
      }
      return { checked: due.length, removedTokens };
    },
  };
}
