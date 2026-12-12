import { logger } from '../config/logger.js';
import { createPushService } from '../modules/notifications/push.service.js';

// Runs inside the server process: sends waiting pushes every few seconds and checks receipts every few minutes.
export function startPushWorker({ db, expo, sendEveryMs = 5_000, receiptsEveryMs = 5 * 60_000 }) {
  const push = createPushService({ db, expo });
  const guard = (name, job) => {
    let running = false;
    return async () => {
      if (running) return;
      running = true;
      try { await job(); } catch (error) { logger.error({ err: error.message }, `Push worker ${name} failed`); } finally { running = false; }
    };
  };
  const timers = [
    setInterval(guard('send', () => push.dispatchPending()), sendEveryMs),
    setInterval(guard('receipts', () => push.checkReceipts()), receiptsEveryMs),
  ];
  timers.forEach((timer) => timer.unref());
  logger.info('Push worker started');
  return () => timers.forEach(clearInterval);
}
