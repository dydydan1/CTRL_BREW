// Usage (in backend/): npm run restore -- <file> --database <name> [--overwrite-live]
// Restores a backup into a database (created if it does not exist). It refuses the database the server uses
// unless --overwrite-live is given; stop the server first when you use it.
import { env } from '../src/config/env.js';
import { keyFromHex, restoreBackup } from '../src/services/backup.js';
import { connectionFromEnv } from '../src/services/backupWorker.js';

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--'));
const at = args.indexOf('--database');
const target = at === -1 ? null : args[at + 1];
if (!file || !target) {
  console.error('Usage: npm run restore -- <file> --database <name> [--overwrite-live]');
  process.exit(1);
}
try {
  const result = await restoreBackup({
    file, key: keyFromHex(env.BACKUP_ENCRYPTION_KEY), connection: connectionFromEnv(), target, allowLive: args.includes('--overwrite-live'),
  });
  console.log(`Restored into "${result.target}" (${result.statements} statements). Check it before you use it: see docs/backup.md.`);
} catch (error) {
  console.error(`Restore failed: ${error.message}`);
  process.exitCode = 1;
}
