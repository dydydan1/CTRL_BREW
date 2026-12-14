import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/config/database.js';

// Rules about the database layout itself, checked against the live schema after all migrations.
const db = createDatabase();
afterAll(() => db.destroy());
const rows = async (sql) => (await db.raw(sql))[0];
const SKIP = "('knex_migrations', 'knex_migrations_lock')";

describe('database layout', () => {
  it('uses InnoDB and utf8mb4 for every table', async () => {
    const tables = await rows(`SELECT table_name AS name, engine AS engine, table_collation AS collation FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' AND table_name NOT IN ${SKIP}`);
    expect(tables.length).toBeGreaterThan(30);
    expect(tables.filter((t) => t.engine !== 'InnoDB' || !t.collation.startsWith('utf8mb4')).map((t) => t.name)).toEqual([]);
  });

  it('gives every table a primary key', async () => {
    const withoutKey = await rows(`SELECT t.table_name AS name FROM information_schema.tables t LEFT JOIN information_schema.table_constraints c
      ON c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.constraint_type = 'PRIMARY KEY'
      WHERE t.table_schema = DATABASE() AND t.table_type = 'BASE TABLE' AND t.table_name NOT IN ${SKIP} AND c.constraint_name IS NULL`);
    expect(withoutKey).toEqual([]);
  });

  it('stores all money as whole centavos in integer columns', async () => {
    const columns = await rows(`SELECT table_name AS t, column_name AS c, data_type AS type FROM information_schema.columns
      WHERE table_schema = DATABASE() AND (column_name LIKE '%centavos%')`);
    expect(columns.length).toBeGreaterThan(10);
    expect(columns.filter((col) => !['int', 'bigint', 'smallint', 'mediumint'].includes(col.type)).map((col) => `${col.t}.${col.c}`)).toEqual([]);
    const floats = await rows(`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND data_type IN ('float', 'double', 'decimal') AND column_name NOT IN ('latitude', 'longitude')`);
    expect(floats).toEqual([]);
  });

  it('stores timestamps with millisecond precision', async () => {
    const coarse = await rows(`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE()
      AND data_type IN ('datetime', 'timestamp') AND datetime_precision <> 3 AND table_name NOT IN ${SKIP}`);
    expect(coarse).toEqual([]);
  });

  it('protects history: foreign keys to orders, users and payments never cascade-delete money records', async () => {
    const risky = await rows(`SELECT rc.table_name AS t, rc.constraint_name AS name, rc.referenced_table_name AS ref FROM information_schema.referential_constraints rc
      WHERE rc.constraint_schema = DATABASE() AND rc.delete_rule = 'CASCADE' AND rc.table_name IN ('payments', 'refunds', 'points_transactions', 'reward_redemptions', 'reviews', 'audit_logs')`);
    expect(risky).toEqual([]);
  });
});
