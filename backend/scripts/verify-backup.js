// Usage (in backend/): npm run backup:verify -- backups/ctrl_brew-20261214-030000.sql.gz.enc
// Reads a backup file end to end (decrypting it) without touching any database.
import { env } from '../src/config/env.js';
import { keyFromHex, verifyBackup } from '../src/services/backup.js';

const file = process.argv[2];
if (!file) {
  console.error('Give the backup file: npm run backup:verify -- <file>');
  process.exit(1);
}
try {
  const result = await verifyBackup(file, keyFromHex(env.BACKUP_ENCRYPTION_KEY));
  console.log(`OK: ${result.tables} tables, ${result.rows} rows, ${result.statements} statements. The file is complete and readable.`);
} catch (error) {
  console.error(`NOT OK: ${error.message}`);
  process.exitCode = 1;
}
