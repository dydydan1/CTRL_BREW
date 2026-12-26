import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { db } from './config/database.js';
import { createApp } from './app.js';
import { createExpoPushFromEnv } from './services/expoPush.js';
import { startBackupWorker } from './services/backupWorker.js';
import { startAnnouncementWorker } from './services/announcementWorker.js';
import { startPushWorker } from './services/pushWorker.js';
import { startGuestEraseWorker } from './services/guestEraseWorker.js';

const app = createApp({ db });

const stopPushWorker = env.PUSH_WORKER_ENABLED ? startPushWorker({ db, expo: createExpoPushFromEnv() }) : () => {};
const stopAnnouncementWorker = env.PUSH_WORKER_ENABLED ? startAnnouncementWorker({ db }) : () => {};
const stopBackupWorker = env.BACKUP_ENABLED ? startBackupWorker({ db }) : () => {};

const stopGuestEraseWorker = startGuestEraseWorker({ db });

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  stopPushWorker();
  stopAnnouncementWorker();
  stopBackupWorker();
  stopGuestEraseWorker();
  server.close(async () => {
    await db.destroy();
    process.exit(0);
  });
  // Force exit if open connections keep the server alive.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
