import { createdAt } from '../columns.js';

export async function up(knex) {
  // The points ledger. A customer's balance is the sum of their rows; rows are never edited or deleted.
  await knex.schema.createTable('points_transactions', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('RESTRICT');
    table.enu('type', ['earn', 'redeem', 'adjust']).notNullable();
    // Positive adds points, negative removes them.
    table.integer('points').notNullable();
    table.bigInteger('order_id').unsigned().nullable().references('orders.id').onDelete('RESTRICT');
    table.string('note', 255).nullable();
    createdAt(knex, table);
    // An order can earn points only once, however many times completion and payment are re-checked.
    table.unique(['order_id', 'type']);
    table.index(['user_id', 'created_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('points_transactions');
}
