// Usage (in backend/): npm run backup
// Makes one backup now, checks it, and removes old ones by the retention settings. Same as the daily job.
import path from 'node:path';
import { db } from '../src/config/database.js';
import { runBackup } from '../src/services/backupWorker.js';

try {
  const result = await runBackup({ db });
  console.log(`Backup written: ${path.relative(process.cwd(), result.file)} (${result.bytes} bytes, ${result.tables} tables, ${result.rows} rows).`);
  console.log('It was read back and checked. A restore into another database is the real proof: see docs/backup.md.');
  if (result.removed.length) console.log(`Removed old backups: ${result.removed.join(', ')}`);
} catch (error) {
  console.error(`Backup failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
