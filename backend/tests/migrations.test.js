import { afterAll, describe, expect, it } from 'vitest';
import knex from 'knex';
import config from '../knexfile.js';

const db = knex(config);

afterAll(() => db.destroy());

const TABLES = [
  'business_settings', 'operating_hours', 'orders', 'order_items', 'order_item_options', 'order_status_history', 'order_counters', 'order_time_proposals', 'payments', 'refunds', 'points_transactions', 'rewards', 'reward_redemptions', 'promotions', 'promotion_usages', 'geofence_notifications', 'notification_preferences', 'push_tokens', 'notifications', 'push_tickets', 'reviews', 'faqs', 'announcements', 'login_throttles', 'special_days',
  'roles', 'permissions', 'role_permissions', 'users', 'customer_profiles', 'refresh_tokens',
  'verification_codes', 'account_deletion_requests', 'push_devices', 'audit_logs', 'categories', 'products',
  'option_groups', 'option_choices', 'product_option_groups',
];

async function existingTables() {
  const [rows] = await db.raw(
    'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()',
  );
  return rows.map((row) => row.name);
}

describe('migrations', () => {
  it('roll back completely and re-apply cleanly', async () => {
    await db.migrate.rollback(undefined, true);
    const afterRollback = await existingTables();
    for (const table of TABLES) expect(afterRollback).not.toContain(table);

    await db.migrate.latest();
    const afterLatest = await existingTables();
    for (const table of TABLES) expect(afterLatest).toContain(table);
  });

  it('report nothing pending after latest', async () => {
    const [, pending] = await db.migrate.list();
    expect(pending).toEqual([]);
  });

  it('use utf8mb4 for every table', async () => {
    const [rows] = await db.raw(
      `SELECT table_name AS name, table_collation AS collation FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name IN (?)`,
      [TABLES],
    );
    expect(rows).toHaveLength(TABLES.length);
    for (const row of rows) expect(row.collation).toMatch(/^utf8mb4_/);
  });
});
