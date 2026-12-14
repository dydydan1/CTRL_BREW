import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/config/database.js';
import { createBackup, hasBackupFor, keyFromHex, listBackups, manilaStamp, pruneBackups, restoreBackup, verifyBackup } from '../src/services/backup.js';
import { connectionFromEnv, runBackup } from '../src/services/backupWorker.js';

const db = createDatabase();
const connection = connectionFromEnv();
const key = randomBytes(32);
let dir;

beforeAll(async () => { dir = await mkdtemp(path.join(tmpdir(), 'ctrl-brew-backup-')); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); await db.destroy(); });

async function checksums() {
  const [tables] = await db.raw("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
  const out = {};
  for (const entry of tables) {
    const table = Object.values(entry)[0];
    const [[row]] = await db.raw('CHECKSUM TABLE ??', [table]);
    out[table] = row.Checksum;
  }
  return out;
}

describe('backup and restore', () => {
  it('restores the database exactly as it was, including awkward values', async () => {
    await db('audit_logs').del();
    await db('refresh_tokens').del();
    await db('users').del();
    const roleRow = await db('roles').where({ code: 'customer' }).first('id');
    const [userId] = await db('users').insert({
      role_id: roleRow.id, full_name: "O'Brien \\ \"Ñandú\" 🍵\nsecond line", email: 'tricky@example.com', password_hash: 'x;-- @@\n;DROP TABLE users',
      mobile_number: null, created_at: new Date('2026-12-10T01:02:03.456Z'),
    });
    await db('audit_logs').insert({
      actor_user_id: userId, actor_role: 'customer', action: 'test.backup', entity_type: 'user', entity_id: String(userId),
      metadata: JSON.stringify({ note: "it's -- @@ fine", list: [1, 2, { deep: null }] }), created_at: new Date('2026-12-10T02:00:00.123Z'),
    });
    const before = await checksums();
    const usersBefore = await db('users').where({ id: userId }).first();

    const result = await createBackup({ connection, dir, key });
    expect(result.file).toMatch(/\.sql\.gz\.enc$/);
    expect(result.rows).toBeGreaterThanOrEqual(2);
    expect((await readFile(result.file)).includes('tricky@example.com')).toBe(false); // encrypted: no readable data
    expect(await verifyBackup(result.file, key)).toMatchObject({ tables: result.tables });

    // Damage the live data, then bring it back.
    await db('audit_logs').del();
    await db('users').where({ id: userId }).update({ full_name: 'changed' });
    await db.raw('DROP TABLE promotion_usages');
    expect(await checksums()).not.toEqual(before);

    await restoreBackup({ file: result.file, key, connection, target: connection.database, allowLive: true });
    expect(await checksums()).toEqual(before);
    expect(await db('users').where({ id: userId }).first()).toEqual(usersBefore);
    expect(await db('audit_logs').where({ action: 'test.backup' })).toHaveLength(1);
    await db('audit_logs').del();
    await db('refresh_tokens').del();
    await db('users').del();
  });

  it('works without encryption and refuses the live database unless told', async () => {
    const result = await createBackup({ connection, dir, key: null, now: new Date('2026-12-11T01:00:00Z') });
    expect(result.file).toMatch(/\.sql\.gz$/);
    await expect(restoreBackup({ file: result.file, connection, target: connection.database })).rejects.toThrow(/overwrite-live/);
    await expect(restoreBackup({ file: result.file, connection, target: 'bad name;' })).rejects.toThrow(/letters, numbers/);
  });

  it('rejects a damaged file, a wrong key and a missing key', async () => {
    const result = await createBackup({ connection, dir, key, now: new Date('2026-12-12T01:00:00Z') });
    await expect(verifyBackup(result.file, randomBytes(32))).rejects.toThrow();
    await expect(verifyBackup(result.file, null)).rejects.toThrow(/encrypted/);
    const bytes = await readFile(result.file);
    bytes[Math.floor(bytes.length / 2)] ^= 0xff;
    const broken = path.join(dir, 'ctrl_brew-20261201-000000.sql.gz.enc');
    await writeFile(broken, bytes);
    await expect(verifyBackup(broken, key)).rejects.toThrow();
    await expect(restoreBackup({ file: broken, key, connection, target: connection.database, allowLive: true })).rejects.toThrow();
    await rm(broken);
  });

  it('leaves no half-written file when the dump fails', async () => {
    const before = await readdir(dir);
    await expect(createBackup({ connection: { ...connection, password: 'wrong' }, dir, key })).rejects.toThrow();
    expect(await readdir(dir)).toEqual(before);
  });
});

describe('retention and naming', () => {
  it('names files by Manila time and finds today\'s backup', async () => {
    expect(manilaStamp(new Date('2026-12-13T17:30:00Z'))).toEqual({ day: '20261214', time: '013000', hour: 1 });
    const folder = await mkdtemp(path.join(tmpdir(), 'ctrl-brew-names-'));
    await writeFile(path.join(folder, 'ctrl_brew-20261214-030000.sql.gz'), 'x');
    await writeFile(path.join(folder, 'notes.txt'), 'x');
    expect(await listBackups(folder)).toEqual(['ctrl_brew-20261214-030000.sql.gz']);
    expect(await hasBackupFor(folder, '20261214')).toBe(true);
    expect(await hasBackupFor(folder, '20261215')).toBe(false);
    expect(await listBackups(path.join(folder, 'missing'))).toEqual([]);
    await rm(folder, { recursive: true });
  });

  it('removes old backups but always keeps the newest few', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'ctrl-brew-prune-'));
    const names = ['20261101', '20261120', '20261201', '20261210', '20261214'].map((d) => `ctrl_brew-${d}-030000.sql.gz`);
    for (const name of names) await writeFile(path.join(folder, name), 'x');
    await writeFile(path.join(folder, 'keep-me.txt'), 'x');
    const now = new Date('2026-12-14T10:00:00Z'); // 14-day retention -> cutoff 30 Nov
    expect(await pruneBackups({ dir: folder, retentionDays: 14, minKeep: 3, now })).toEqual([names[0], names[1]]);
    expect(await readdir(folder)).toContain('keep-me.txt');
    // everything is old, but the newest 3 stay
    expect(await pruneBackups({ dir: folder, retentionDays: 1, minKeep: 3, now: new Date('2027-06-01T00:00:00Z') })).toEqual([]);
    expect((await listBackups(folder))).toHaveLength(3);
    await rm(folder, { recursive: true });
  });

  it('checks the encryption key format', () => {
    expect(keyFromHex('')).toBeNull();
    expect(keyFromHex('ab'.repeat(32))).toHaveLength(32);
    expect(() => keyFromHex('short')).toThrow(/64 hex/);
  });
});

describe('the daily job', () => {
  it('writes the backup, prunes old ones and records it in the audit log', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'ctrl-brew-job-'));
    for (const d of ['20250101', '20250102', '20250103']) await writeFile(path.join(folder, `ctrl_brew-${d}-030000.sql.gz`), 'x');
    await db('audit_logs').del();
    const result = await runBackup({ db, dir: folder, key });
    expect(result.removed).toEqual(['ctrl_brew-20250101-030000.sql.gz']); // default: 14 days kept, newest 3 always
    expect(await listBackups(folder)).toHaveLength(3);
    const entry = await db('audit_logs').where({ action: 'backup.completed' }).first();
    expect(entry).toMatchObject({ actor_role: 'system', entity_type: 'backup', entity_id: path.basename(result.file) });
    await expect(runBackup({ db, dir: folder, key: randomBytes(31) })).rejects.toThrow();
    expect(await db('audit_logs').where({ action: 'backup.failed' })).toHaveLength(1);
    await db('audit_logs').del();
    await rm(folder, { recursive: true });
  });
});
