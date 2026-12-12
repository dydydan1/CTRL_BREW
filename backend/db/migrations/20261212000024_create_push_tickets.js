import { createdAt } from '../columns.js';

export async function up(knex) {
  await knex.schema.alterTable('notifications', (table) => {
    // Failed tries so far; after a few the push is given up on instead of being retried forever.
    table.tinyint('push_attempts').unsigned().notNullable().defaultTo(0);
  });

  // What Expo answered for each push. The receipt is checked about 15 minutes later to find phones that can no longer be reached.
  await knex.schema.createTable('push_tickets', (table) => {
    table.bigIncrements('id');
    table.bigInteger('notification_id').unsigned().notNullable().references('notifications.id').onDelete('CASCADE');
    table.string('token', 255).notNullable();
    table.string('expo_ticket_id', 64).notNullable().unique();
    table.datetime('receipt_checked_at', { precision: 3 }).nullable();
    createdAt(knex, table);
    table.index(['receipt_checked_at', 'created_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('push_tickets');
  await knex.schema.alterTable('notifications', (table) => {
    table.dropColumn('push_attempts');
  });
}
