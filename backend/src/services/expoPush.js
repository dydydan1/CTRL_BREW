import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

// Verified against https://docs.expo.dev/push-notifications/sending-notifications/ on 2026-12-13:
// POST /--/api/v2/push/send (up to 100 messages) and POST /--/api/v2/push/getReceipts (up to 1000 ids).
export const MAX_MESSAGES_PER_REQUEST = 100;
export const MAX_RECEIPTS_PER_REQUEST = 1000;

export function createExpoPushClient({ baseUrl, accessToken, fetchImpl = fetch }) {
  async function post(path, body) {
    const response = await fetchImpl(`${baseUrl}/--/api/v2/push/${path}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        // Only needed when enhanced push security is on; without it Expo wants no authentication.
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) : {};
    if (!response.ok) {
      // Log Expo's error codes, never the tokens or the message text.
      logger.error({ status: response.status, codes: (json.errors ?? []).map((e) => e.code), path }, 'Expo push request rejected');
      throw new Error(`Expo push request failed with ${response.status}`);
    }
    return json;
  }

  return {
    // Returns one ticket per message, in order: { status: 'ok', id } or { status: 'error', message, details: { error } }.
    async send(messages) {
      const json = await post('send', messages);
      if (!Array.isArray(json.data) || json.data.length !== messages.length) throw new Error('Expo returned an unexpected answer');
      return json.data;
    },
    // Returns { [ticketId]: { status, message?, details? } }. Ids with no receipt yet are left out.
    async getReceipts(ids) {
      const json = await post('getReceipts', { ids });
      return json.data ?? {};
    },
  };
}

export function createExpoPushFromEnv() {
  return createExpoPushClient({ baseUrl: env.EXPO_PUSH_URL, accessToken: env.EXPO_ACCESS_TOKEN });
}
