import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/config/database.js';
import { createExpoPushClient } from '../src/services/expoPush.js';
import { createPushService } from '../src/modules/notifications/push.service.js';
import { notify } from '../src/modules/notifications/notifications.service.js';

const db = createDatabase();

// A pretend Expo that records what it was sent and answers like the real one.
function fakeExpo({ tickets, receipts = {}, failSend = false } = {}) {
  const calls = { send: [], receipts: [] };
  let counter = 0;
  return {
    calls,
    async send(messages) {
      calls.send.push(messages);
      if (failSend) throw new Error('network down');
      return messages.map((m, i) => tickets?.(m, i) ?? { status: 'ok', id: `ticket-${++counter}` });
    },
    async getReceipts(ids) {
      calls.receipts.push(ids);
      return Object.fromEntries(ids.filter((id) => receipts[id]).map((id) => [id, receipts[id]]));
    },
  };
}

let userA; let userB;
async function addUser(email) {
  const role = await db('roles').where({ code: 'customer' }).first('id');
  const [id] = await db('users').insert({ role_id: role.id, full_name: email, email, password_hash: 'x', email_verified_at: new Date() });
  return id;
}
const addToken = (userId, token) => db('push_tokens').insert({ user_id: userId, token, platform: 'android', last_seen_at: new Date() });
const make = (userId, key = 'k1', extra = {}) => notify(db, {
  userId, category: 'orders', title: 'Order ready', body: 'Come get it.', data: { orderId: 7 }, dedupeKey: key, ...extra,
});
const status = async (id) => (await db('notifications').where({ id }).first()).push_status;

async function clean() {
  await db('push_tickets').del();
  await db('notifications').del();
  await db('push_tokens').del();
  await db('notification_preferences').del();
  await db('users').del();
}
beforeEach(async () => {
  await clean();
  userA = await addUser('a@example.com');
  userB = await addUser('b@example.com');
});
afterAll(async () => {
  await clean();
  await db.destroy();
});

describe('sending pending pushes', () => {
  it('sends one message per registered phone with the title, text and data', async () => {
    await addToken(userA, 'ExponentPushToken[phone1]');
    await addToken(userA, 'ExponentPushToken[phone2]');
    const { id } = await make(userA);
    const expo = fakeExpo();
    const result = await createPushService({ db, expo }).dispatchPending();
    expect(result).toMatchObject({ sent: 1 });
    expect(expo.calls.send).toHaveLength(1);
    expect(expo.calls.send[0].map((m) => m.to).sort()).toEqual(['ExponentPushToken[phone1]', 'ExponentPushToken[phone2]']);
    expect(expo.calls.send[0][0]).toMatchObject({ title: 'Order ready', body: 'Come get it.', data: { orderId: 7, notificationId: id, category: 'orders' } });
    expect(await status(id)).toBe('sent');
    expect(await db('push_tickets')).toHaveLength(2);
  });

  it('never sends the same notification twice', async () => {
    await addToken(userA, 'ExponentPushToken[phone1]');
    await make(userA);
    const expo = fakeExpo();
    const push = createPushService({ db, expo });
    await push.dispatchPending();
    await push.dispatchPending();
    expect(expo.calls.send).toHaveLength(1);
  });

  it('sends once even when two servers run at the same moment', async () => {
    await addToken(userA, 'ExponentPushToken[phone1]');
    for (let i = 0; i < 5; i += 1) await make(userA, `k${i}`);
    const expo = fakeExpo();
    const push = createPushService({ db, expo });
    await Promise.all([push.dispatchPending(), push.dispatchPending()]);
    const sentMessages = expo.calls.send.flat();
    expect(sentMessages).toHaveLength(5);
    expect(new Set(sentMessages.map((m) => m.data.notificationId)).size).toBe(5);
  });

  it('skips customers with no phone registered and categories switched off', async () => {
    await addToken(userA, 'ExponentPushToken[phone1]');
    await db('notification_preferences').insert({ user_id: userA, orders: false });
    const off = await make(userA);
    const noPhone = await make(userB);
    const expo = fakeExpo();
    const result = await createPushService({ db, expo }).dispatchPending();
    expect(result).toMatchObject({ sent: 0, skipped: 1 });
    expect(expo.calls.send).toHaveLength(0);
    expect(await status(off.id)).toBe('skipped');
    expect(await status(noPhone.id)).toBe('skipped');
  });

  it('removes a phone Expo says is no longer registered', async () => {
    await addToken(userA, 'ExponentPushToken[old]');
    await addToken(userA, 'ExponentPushToken[new]');
    const { id } = await make(userA);
    const expo = fakeExpo({ tickets: (m) => (m.to.includes('old')
      ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
      : { status: 'ok', id: 'ticket-new' }) });
    await createPushService({ db, expo }).dispatchPending();
    expect((await db('push_tokens')).map((t) => t.token)).toEqual(['ExponentPushToken[new]']);
    expect(await status(id)).toBe('sent');
  });

  it('marks a push failed when Expo refuses every phone', async () => {
    await addToken(userA, 'ExponentPushToken[phone1]');
    const { id } = await make(userA);
    const expo = fakeExpo({ tickets: () => ({ status: 'error', message: 'nope', details: { error: 'MessageTooBig' } }) });
    expect((await createPushService({ db, expo }).dispatchPending()).failed).toBe(1);
    expect(await status(id)).toBe('failed');
  });

  it('retries when Expo cannot be reached, and gives up after five tries', async () => {
    await addToken(userA, 'ExponentPushToken[phone1]');
    const { id } = await make(userA);
    const push = createPushService({ db, expo: fakeExpo({ failSend: true }) });
    for (let i = 0; i < 4; i += 1) {
      expect((await push.dispatchPending()).retry).toBe(1);
      expect(await status(id)).toBe('pending');
    }
    expect((await push.dispatchPending()).failed).toBe(1);
    expect(await status(id)).toBe('failed');
  });

  it('splits big batches into requests of at most 100 messages', async () => {
    await addToken(userA, 'ExponentPushToken[phone1]');
    for (let i = 0; i < 120; i += 1) await make(userA, `bulk${i}`);
    const expo = fakeExpo();
    const push = createPushService({ db, expo });
    await push.dispatchPending(150);
    expect(expo.calls.send.map((c) => c.length)).toEqual([100, 20]);
  });
});

describe('checking receipts', () => {
  const later = (minutes) => new Date(Date.now() + minutes * 60_000);

  it('waits 15 minutes, then removes phones reported as unregistered', async () => {
    await addToken(userA, 'ExponentPushToken[gone]');
    await addToken(userB, 'ExponentPushToken[fine]');
    await make(userA);
    await make(userB);
    const expo = fakeExpo({ receipts: { 'ticket-1': { status: 'error', message: 'x', details: { error: 'DeviceNotRegistered' } }, 'ticket-2': { status: 'ok' } } });
    const push = createPushService({ db, expo });
    await push.dispatchPending();
    expect((await push.checkReceipts()).checked).toBe(0); // too early
    const result = await push.checkReceipts(later(16));
    expect(result).toEqual({ checked: 2, removedTokens: 1 });
    expect((await db('push_tokens')).map((t) => t.token)).toEqual(['ExponentPushToken[fine]']);
    expect((await push.checkReceipts(later(17))).checked).toBe(0); // each ticket is checked once
  });

  it('keeps a ticket until its receipt exists, and drops it after 24 hours', async () => {
    await addToken(userA, 'ExponentPushToken[phone1]');
    await make(userA);
    const push = createPushService({ db, expo: fakeExpo({ receipts: {} }) });
    await push.dispatchPending();
    await push.checkReceipts(later(16));
    expect(await db('push_tickets').whereNull('receipt_checked_at')).toHaveLength(1);
    await push.checkReceipts(later(25 * 60));
    expect(await db('push_tickets').whereNull('receipt_checked_at')).toHaveLength(0);
  });
});

describe('Expo client', () => {
  it('posts to the documented endpoints and only adds a bearer token when one is set', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push({ url, init });
      return { ok: true, text: async () => JSON.stringify(url.endsWith('send') ? { data: [{ status: 'ok', id: 't1' }] } : { data: { t1: { status: 'ok' } } }) };
    };
    const plain = createExpoPushClient({ baseUrl: 'https://exp.host', fetchImpl });
    expect(await plain.send([{ to: 'ExponentPushToken[a]', body: 'hi' }])).toEqual([{ status: 'ok', id: 't1' }]);
    expect(await plain.getReceipts(['t1'])).toEqual({ t1: { status: 'ok' } });
    expect(seen[0].url).toBe('https://exp.host/--/api/v2/push/send');
    expect(seen[1].url).toBe('https://exp.host/--/api/v2/push/getReceipts');
    expect(JSON.parse(seen[1].init.body)).toEqual({ ids: ['t1'] });
    expect(seen[0].init.headers.Authorization).toBeUndefined();

    const secured = createExpoPushClient({ baseUrl: 'https://exp.host', accessToken: 'secret', fetchImpl });
    await secured.send([{ to: 'ExponentPushToken[a]', body: 'hi' }]);
    expect(seen[2].init.headers.Authorization).toBe('Bearer secret');
  });

  it('treats an error status or a wrong-sized answer as a failure', async () => {
    const bad = createExpoPushClient({ baseUrl: 'https://exp.host', fetchImpl: async () => ({ ok: false, status: 429, text: async () => '{"errors":[{"code":"TOO_MANY_REQUESTS"}]}' }) });
    await expect(bad.send([{ to: 'x' }])).rejects.toThrow('429');
    const short = createExpoPushClient({ baseUrl: 'https://exp.host', fetchImpl: async () => ({ ok: true, text: async () => '{"data":[]}' }) });
    await expect(short.send([{ to: 'x' }])).rejects.toThrow();
  });
});
