import { createdAt, timestamps } from '../columns.js';

export const NOTIFICATION_CATEGORIES = ['promotions', 'geofence', 'orders', 'payments', 'loyalty', 'rewards'];

export async function up(knex) {
  // One row per customer; no row means every category is on.
  await knex.schema.createTable('notification_preferences', (table) => {
    table.bigInteger('user_id').unsigned().primary().references('users.id').onDelete('CASCADE');
    for (const category of NOTIFICATION_CATEGORIES) table.boolean(category).notNullable().defaultTo(true);
    timestamps(knex, table);
  });

  // A phone's Expo push token. One token belongs to one customer at a time; signing in on the phone moves it.
  await knex.schema.createTable('push_tokens', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('CASCADE');
    table.string('token', 255).notNullable().unique();
    table.enu('platform', ['ios', 'android']).notNullable();
    table.datetime('last_seen_at', { precision: 3 }).notNullable();
    createdAt(knex, table);
    table.index('user_id');
  });

  // The in-app list and the queue for push. dedupe_key makes a repeated event a no-op.
  await knex.schema.createTable('notifications', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('CASCADE');
    table.enu('category', NOTIFICATION_CATEGORIES).notNullable();
    table.string('title', 120).notNullable();
    table.string('body', 500).notNullable();
    table.json('data').nullable();
    table.string('dedupe_key', 120).notNullable();
    table.datetime('read_at', { precision: 3 }).nullable();
    // pending: waiting to be pushed. skipped: the customer switched the category off, or has no phone registered.
    table.enu('push_status', ['pending', 'sent', 'skipped', 'failed']).notNullable().defaultTo('pending');
    createdAt(knex, table);
    table.unique(['user_id', 'dedupe_key']);
    table.index(['user_id', 'created_at']);
    table.index('push_status');
  });
}

export async function down(knex) {
  await knex.schema.dropTable('notifications');
  await knex.schema.dropTable('push_tokens');
  await knex.schema.dropTable('notification_preferences');
}
