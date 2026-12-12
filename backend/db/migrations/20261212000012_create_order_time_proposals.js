import { createdAt } from '../columns.js';

export async function up(knex) {
  // Staff suggest another pickup time for a scheduled order. The order stays Pending until the customer accepts.
  await knex.schema.createTable('order_time_proposals', (table) => {
    table.bigIncrements('id');
    table.bigInteger('order_id').unsigned().notNullable().references('orders.id').onDelete('CASCADE');
    table.datetime('proposed_for', { precision: 3 }).notNullable();
    table.string('note', 255).nullable();
    table.enu('status', ['open', 'accepted', 'declined', 'superseded']).notNullable().defaultTo('open');
    table.bigInteger('proposed_by').unsigned().nullable().references('users.id').onDelete('SET NULL');
    // If the customer declines, the new time they ask for instead (optional).
    table.datetime('requested_for', { precision: 3 }).nullable();
    createdAt(knex, table);
    table.datetime('responded_at', { precision: 3 }).nullable();
    table.index(['order_id', 'status']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('order_time_proposals');
}
