# Database backup and restore

Backups are made by the server itself, in Node, so nothing extra is needed (no `mysqldump`), including on Windows.
A backup is a compressed (gzip) file of SQL statements: every table's structure and rows, taken from one consistent snapshot, so orders arriving during the backup cannot make it inconsistent. With a key set it is also encrypted (AES-256-GCM), which also detects any change or damage to the file.

## What runs automatically

- Setting `BACKUP_ENABLED` is on by default in production, off elsewhere (turn on in dev with `BACKUP_ENABLED=true`).
- Every 10 minutes the server checks whether there is a backup for today (Philippine day). From `BACKUP_HOUR` (default 3 AM Manila) on, if there is none, it makes one. A restart or a failed try is retried at the next check, so a missed night is caught up.
- Each new file is read back and checked before it is kept. A half-written file is never kept (it is written as `.partial` first).
- Old files are deleted by retention (below). Each run is written to the audit log as `backup.completed` or `backup.failed` (role `system`), which the owner can see in `/owner/audit-logs`.
- Run one by hand any time: `npm run backup` (in `backend/`).

## Settings (`.env`)

| Setting | Default | Meaning |
| --- | --- | --- |
| `BACKUP_ENABLED` | true in production, false otherwise | Turns the daily job on |
| `BACKUP_DIR` | `backups` | Folder for the files (relative to where the server starts) |
| `BACKUP_HOUR` | 3 | Philippine hour from which the day's backup is made |
| `BACKUP_RETENTION_DAYS` | 14 | Backups older than this are deleted |
| `BACKUP_MIN_KEEP` | 3 | The newest backups are always kept, whatever their age, so a long outage never empties the folder |
| `BACKUP_ENCRYPTION_KEY` | none | 64 hex characters. **Required in production.** |

Make a key: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

## Protecting backups

- A backup holds every customer's data, so in production it is always encrypted (the server refuses to start with backups on and no key).
- **Keep the key somewhere other than the server and the backup folder** (a password manager, plus a sealed copy with someone trusted). Without the key an encrypted backup cannot be opened by anyone, including us. Losing the key means losing the backups.
- Files are created readable only by the account that runs the server (mode 600 in a 700 folder; Windows ignores these modes, so keep the folder in a location only that account can read).
- The backup folder is in `.gitignore`. Never commit a backup or the key.
- **Copy backups off the machine** (another disk, cloud storage, or the hosting provider's snapshots). A backup on the same disk does not survive that disk failing. The server does not do this copy yet (see limits).

## Check a backup file

`npm run backup:verify -- backups/ctrl_brew-20261214-030000.sql.gz.enc`

This decrypts and reads the whole file without touching any database and says how many tables and rows it holds. It proves the file is complete and unaltered. It does **not** prove the data restores; for that, do the drill below.

## Restore

Always restore into a **new, separate database first**, check it, and only then decide what to do with the live one.

1. Find the file: `backups/ctrl_brew-YYYYMMDD-HHMMSS.sql.gz[.enc]` (the time in the name is Philippine time).
2. Put the key in `BACKUP_ENCRYPTION_KEY` in `.env` (if the file ends in `.enc`).
3. Restore: `npm run restore -- backups/<file> --database ctrl_brew_restored`
   The database is created if it does not exist (the database user needs permission to create databases; otherwise create it first). Tables in it with the same names are replaced.
4. Check it: compare row counts with what you expect, for example
   `SELECT (SELECT COUNT(*) FROM users), (SELECT COUNT(*) FROM orders), (SELECT COUNT(*) FROM payments);`
   and look at the newest order and audit log entry (they should match the backup time).
5. To make it the live data after a disaster: stop the server, then
   `npm run restore -- backups/<file> --database <live database name> --overwrite-live`
   (or point `DB_NAME` at the restored database). Start the server; it applies any newer migrations on start with `npm run dev`, or run `npm run migrate:latest`.

The restore refuses to touch the database the server is using unless `--overwrite-live` is given, and it checks the whole file before it changes anything, so a damaged file never starts a restore.
Everything written after the backup time is not in the backup. After restoring, check recent online payments with Xendit and re-enter or refund any that the shop's records no longer show.

## Restore drill (do this, do not assume)

A backup you have never restored is a guess. Do the steps above into a scratch database:

- once now, before real customers use the system,
- after any change to the database layout, and
- at least every three months.

Write the date and result down. Drop the scratch database afterwards.

## What was tested

The automated tests (`tests/backup.test.js`) make an encrypted backup of the test database, damage the live data (deleted rows, an altered row, a dropped table), restore the backup, and confirm every table's checksum is identical to before. Awkward values (quotes, line breaks, emoji, JSON, empty fields, millisecond timestamps, a value that looks like the file's own separator) are included. They also confirm that a damaged file, a wrong key and a missing key are all rejected, that no half-written file is left after a failure, and that retention keeps the right files.
A manual drill with the command-line scripts (backup, verify, restore into a second database, compare counts) was also done on the development database.
**Not tested:** restoring on your own computer or the production host, a very large database, and automatic copying to another place. Run the drill there.

## Limits

- The dump is in memory-friendly streams, but very large databases (many gigabytes) are better served by the database provider's own snapshots or `mysqldump`/`xtrabackup`; use those too once the production host is chosen.
- Only tables and rows are saved. The schema has no views, triggers or stored routines; if one is ever added, extend `src/services/backup.js`.
- The daily job runs inside the server process, so it runs only while the server runs. If several server copies run, each may make a backup (harmless, but wasteful); run the job on one with `BACKUP_ENABLED=false` on the others.
- No automatic off-machine copy and no alert if backups fail (failures are logged and in the audit log). Add both when the hosting is chosen.
