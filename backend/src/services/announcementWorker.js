import { logger } from '../config/logger.js';
import { createAnnouncementsService } from '../modules/content/announcements.service.js';

// Runs inside the server process: publishes announcements whose scheduled time has come.
export function startAnnouncementWorker({ db, everyMs = 30_000 }) {
  const announcements = createAnnouncementsService({ db });
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const ids = await announcements.publishDue();
      if (ids.length) logger.info({ ids }, 'Published scheduled announcements');
    } catch (error) {
      logger.error({ err: error.message }, 'Announcement worker failed');
    } finally {
      running = false;
    }
  }, everyMs);
  timer.unref();
  logger.info('Announcement worker started');
  return () => clearInterval(timer);
}
