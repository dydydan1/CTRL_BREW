import path from 'node:path';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { recordAudit } from '../modules/audit/audit.service.js';
import { createBackup, hasBackupFor, keyFromHex, manilaStamp, pruneBackups } from './backup.js';

export const connectionFromEnv = () => ({
  host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME,
  ssl: env.DB_SSL ? { rejectUnauthorized: true } : undefined, allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL,
});

const SYSTEM = { id: null, role: 'system' };

// One backup run: write, check, delete old ones, and leave a trace in the audit log.
export async function runBackup({ db, dir = path.resolve(env.BACKUP_DIR), key = keyFromHex(env.BACKUP_ENCRYPTION_KEY), now = new Date() }) {
  try {
    const result = await createBackup({ connection: connectionFromEnv(), dir, key, now });
    const removed = await pruneBackups({ dir, retentionDays: env.BACKUP_RETENTION_DAYS, minKeep: env.BACKUP_MIN_KEEP, now });
    await recordAudit(db, {
      actor: SYSTEM, action: 'backup.completed', entityType: 'backup', entityId: path.basename(result.file),
      metadata: { bytes: result.bytes, tables: result.tables, rows: result.rows, encrypted: Boolean(key), removedOld: removed.length },
    });
    return { ...result, removed };
  } catch (error) {
    await recordAudit(db, { actor: SYSTEM, action: 'backup.failed', entityType: 'backup', entityId: null, metadata: { reason: error.message } }).catch(() => {});
    throw error;
  }
}

// Runs inside the server process. Every 10 minutes it checks whether today's backup (Philippine day) exists
// and, from BACKUP_HOUR on, makes it. A restart or a failed try is simply retried at the next check.
export function startBackupWorker({ db, everyMs = 10 * 60_000 }) {
  const dir = path.resolve(env.BACKUP_DIR);
  let running = false;
  const check = async () => {
    if (running) return;
    running = true;
    try {
      const { day, hour } = manilaStamp(new Date());
      if (hour >= env.BACKUP_HOUR && !(await hasBackupFor(dir, day))) {
        const result = await runBackup({ db, dir });
        logger.info({ file: path.basename(result.file), bytes: result.bytes, rows: result.rows }, 'Daily backup completed');
      }
    } catch (error) {
      logger.error({ err: error.message }, 'Daily backup failed; will retry');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(check, everyMs);
  timer.unref();
  check();
  logger.info({ dir, hour: env.BACKUP_HOUR }, 'Backup worker started');
  return () => clearInterval(timer);
}
