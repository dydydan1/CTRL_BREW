import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, chmod, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough, Readable, pipeline } from 'node:stream';
import { promisify } from 'node:util';
import { createGunzip, createGzip } from 'node:zlib';
import { escape, escapeId } from 'mysql2';
import mysqlPromise from 'mysql2/promise';

// A logical backup in pure Node, so it needs no mysqldump and works on Windows too.
// File = a text file of SQL statements, each ended by a line "-- @@" (values are escaped, so a real line break
// never appears inside a value), compressed with gzip and, when a key is given, encrypted with AES-256-GCM.
//   encrypted layout: "CBK1" + 12-byte IV + ciphertext + 16-byte tag
// shortcut: no views, triggers or stored routines (the schema has none); add them here if migrations ever create some.
const run = promisify(pipeline);
const DELIMITER = '-- @@';
const MAGIC = Buffer.from('CBK1');
const BATCH_ROWS = 200;
const NAME = /^ctrl_brew-(\d{8})-(\d{6})\.sql\.gz(\.enc)?$/;

export function keyFromHex(hex) {
  if (!hex) return null;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('BACKUP_ENCRYPTION_KEY must be 64 hex characters (32 bytes).');
  return Buffer.from(hex, 'hex');
}

const pad = (n) => String(n).padStart(2, '0');
// Philippine time (UTC+8, no daylight saving) in the file name, so "today's backup" means the shop's today.
export function manilaStamp(instant) {
  const d = new Date(instant.getTime() + 8 * 3600 * 1000);
  const day = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
  return { day, time: `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`, hour: d.getUTCHours() };
}

const connectionOptions = (config, extra = {}) => ({
  host: config.host, port: config.port, user: config.user, password: config.password, database: config.database,
  ssl: config.ssl, allowPublicKeyRetrieval: config.allowPublicKeyRetrieval, charset: 'utf8mb4',
  timezone: 'Z', dateStrings: true, jsonStrings: true, supportBigNumbers: true, bigNumberStrings: true, ...extra,
});

async function* dumpStatements(conn, database) {
  yield `-- Top G Fog and Brew backup\n-- database: ${database}\n-- created (UTC): ${new Date().toISOString()}\n${DELIMITER}\n`;
  for (const statement of ['SET NAMES utf8mb4', "SET time_zone = '+00:00'", 'SET FOREIGN_KEY_CHECKS = 0', 'SET UNIQUE_CHECKS = 0', "SET sql_mode = 'NO_AUTO_VALUE_ON_ZERO'"]) {
    yield `${statement}\n${DELIMITER}\n`;
  }
  const [tables] = await conn.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
  let rowTotal = 0;
  for (const entry of tables) {
    const table = Object.values(entry)[0];
    const [[created]] = await conn.query(`SHOW CREATE TABLE ${escapeId(table)}`);
    yield `DROP TABLE IF EXISTS ${escapeId(table)}\n${DELIMITER}\n${created['Create Table']}\n${DELIMITER}\n`;
    let columns = null;
    let batch = [];
    const flush = () => {
      const sql = `INSERT INTO ${escapeId(table)} (${columns.map(escapeId).join(', ')}) VALUES ${batch.join(', ')}\n${DELIMITER}\n`;
      batch = [];
      return sql;
    };
    // Streamed, so a big table is never held in memory at once.
    for await (const row of conn.connection.query(`SELECT * FROM ${escapeId(table)}`).stream()) {
      columns ??= Object.keys(row);
      batch.push(`(${columns.map((column) => escape(row[column])).join(', ')})`);
      rowTotal += 1;
      if (batch.length >= BATCH_ROWS) yield flush();
    }
    if (batch.length) yield flush();
  }
  yield `SET FOREIGN_KEY_CHECKS = 1\n${DELIMITER}\n-- backup complete tables=${tables.length} rows=${rowTotal}\n${DELIMITER}\n`;
}

// Writes one backup file into `dir` and checks it can be read back before keeping it.
export async function createBackup({ connection, dir, key = null, now = new Date() }) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const { day, time } = manilaStamp(now);
  const finalPath = path.join(dir, `ctrl_brew-${day}-${time}.sql.gz${key ? '.enc' : ''}`);
  const partial = `${finalPath}.partial`;
  const conn = await mysqlPromise.createConnection(connectionOptions(connection));
  try {
    await conn.query("SET time_zone = '+00:00'");
    // One consistent snapshot, so the file is the database as it was at one moment even while orders keep coming in.
    await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    const out = createWriteStream(partial, { mode: 0o600 });
    const steps = [Readable.from(dumpStatements(conn, connection.database)), createGzip()];
    let cipher = null;
    if (key) {
      const iv = randomBytes(12);
      cipher = createCipheriv('aes-256-gcm', key, iv);
      out.write(Buffer.concat([MAGIC, iv]));
      steps.push(cipher);
    }
    await run(...steps, out);
    if (cipher) await appendFile(partial, cipher.getAuthTag());
    await conn.query('COMMIT');
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  } finally {
    await conn.end();
  }
  try {
    const summary = await verifyBackup(partial, key);
    await rename(partial, finalPath);
    await chmod(finalPath, 0o600).catch(() => {});
    return { file: finalPath, bytes: (await stat(finalPath)).size, ...summary };
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

// Plain text of a backup file, as a stream. A wrong key or a damaged file makes the stream fail with an error.
async function readPlain(file, key) {
  const raw = (options) => createReadStream(file, options);
  const { size } = await stat(file);
  const handle = await open(file, 'r');
  const header = Buffer.alloc(16);
  const tag = Buffer.alloc(16);
  try {
    await handle.read(header, 0, 16, 0);
    if (size >= 32) await handle.read(tag, 0, 16, size - 16);
  } finally {
    await handle.close();
  }
  // The first bytes say what the file is: our marker means encrypted, otherwise it must be plain gzip.
  const encrypted = header.subarray(0, 4).equals(MAGIC);
  if (!encrypted && !(header[0] === 0x1f && header[1] === 0x8b)) throw new Error('This is not a Top G Fog and Brew backup file.');
  if (encrypted && !key) throw new Error('This backup is encrypted. Set BACKUP_ENCRYPTION_KEY.');
  const out = new PassThrough();
  const done = (error) => { if (error) out.destroy(error); };
  if (!encrypted) {
    pipeline(raw(), createGunzip(), out, done);
    return out;
  }
  if (size < 4 + 12 + 16) throw new Error('The backup file is too short.');
  const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(4, 16));
  decipher.setAuthTag(tag);
  pipeline(raw({ start: 16, end: size - 17 }), decipher, createGunzip(), out, done);
  return out;
}

// Yields one SQL statement at a time (comment-only blocks are skipped; the closing note is reported).
async function* statementsOf(file, key) {
  const stream = await readPlain(file, key);
  let pending = '';
  let lines = [];
  const take = function* (text) {
    pending += text;
    let at;
    while ((at = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, at);
      pending = pending.slice(at + 1);
      if (line === DELIMITER) {
        const body = lines.filter((l) => !l.startsWith('--')).join('\n').trim();
        const complete = lines.find((l) => l.startsWith('-- backup complete'));
        lines = [];
        if (complete) yield { complete };
        if (body) yield { sql: body };
      } else {
        lines.push(line);
      }
    }
  };
  for await (const chunk of stream) yield* take(chunk.toString('utf8'));
  if (lines.some((l) => l.trim())) throw new Error('The backup file ends in the middle of a statement.');
}

// Reads the whole file (decrypting and checking it) without touching any database.
export async function verifyBackup(file, key = null) {
  let statements = 0;
  let complete = null;
  for await (const item of statementsOf(file, key)) {
    if (item.complete) complete = item.complete;
    else statements += 1;
  }
  if (!complete) throw new Error('The backup file is incomplete: its closing note is missing.');
  const [, tables, rows] = /tables=(\d+) rows=(\d+)/.exec(complete);
  return { statements, tables: Number(tables), rows: Number(rows) };
}

// Replaces the tables in `target` with the ones in the file. The target is the live database only with allowLive.
export async function restoreBackup({ file, key = null, connection, target, allowLive = false }) {
  if (!target) throw new Error('Say which database to restore into.');
  if (!/^[A-Za-z0-9_]+$/.test(target)) throw new Error('The database name may use only letters, numbers and _.');
  if (target === connection.database && !allowLive) {
    throw new Error(`"${target}" is the database the server uses. Restore into another database, or pass --overwrite-live after stopping the server.`);
  }
  await verifyBackup(file, key); // never start a restore from a damaged file
  const conn = await mysqlPromise.createConnection(connectionOptions(connection, { database: undefined }));
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS ${escapeId(target)} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    await conn.query(`USE ${escapeId(target)}`);
    let executed = 0;
    for await (const item of statementsOf(file, key)) {
      if (item.sql) { await conn.query(item.sql); executed += 1; }
    }
    return { target, statements: executed };
  } finally {
    await conn.end();
  }
}

export async function listBackups(dir) {
  const names = await readdir(dir).catch((error) => (error.code === 'ENOENT' ? [] : Promise.reject(error)));
  return names.filter((name) => NAME.test(name)).sort(); // the name sorts by date and time
}

// Deletes backups older than the retention, but always keeps the newest `minKeep` so a long outage never empties the folder.
export async function pruneBackups({ dir, retentionDays, minKeep, now = new Date() }) {
  const names = await listBackups(dir);
  const cutoff = manilaStamp(new Date(now.getTime() - retentionDays * 24 * 3600 * 1000)).day;
  const removed = [];
  for (const name of names.slice(0, Math.max(0, names.length - minKeep))) {
    if (NAME.exec(name)[1] < cutoff) {
      await rm(path.join(dir, name));
      removed.push(name);
    }
  }
  return removed;
}

export async function hasBackupFor(dir, day) {
  return (await listBackups(dir)).some((name) => NAME.exec(name)[1] === day);
}
