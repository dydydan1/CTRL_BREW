import { createdAt } from '../columns.js';

export async function up(knex) {
  // One row per customer per Philippine day, which is the daily limit. It holds no position: only who, which day and which offer.
  // Phase 9 reads rows with status 'pending' to send the push.
  await knex.schema.createTable('geofence_notifications', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('CASCADE');
    table.date('local_date').notNullable();
    table.bigInteger('promotion_id').unsigned().notNullable().references('promotions.id').onDelete('RESTRICT');
    table.string('status', 20).notNullable().defaultTo('pending');
    createdAt(knex, table);
    table.unique(['user_id', 'local_date']);
    table.index('status');
  });
}

export async function down(knex) {
  await knex.schema.dropTable('geofence_notifications');
}
