import { timestamps } from '../columns.js';

export async function up(knex) {
  // One row per payment attempt. Cash is one row created when staff confirm the money was received.
  // Online attempts (Xendit) add provider columns' values later; failed and expired attempts stay as history.
  await knex.schema.createTable('payments', (table) => {
    table.bigIncrements('id');
    table.bigInteger('order_id').unsigned().notNullable().references('orders.id').onDelete('RESTRICT');
    table.enu('method', ['cash', 'gcash', 'maya', 'card']).notNullable();
    table.enu('status', ['pending', 'paid', 'failed', 'expired']).notNullable().defaultTo('pending');
    table.integer('amount_centavos').unsigned().notNullable();
    table.string('provider', 20).nullable();
    table.string('provider_reference', 100).nullable();
    // The staff member who confirmed the cash. Empty for online payments.
    table.bigInteger('verified_by').unsigned().nullable().references('users.id').onDelete('SET NULL');
    table.datetime('paid_at', { precision: 3 }).nullable();
    timestamps(knex, table);
    table.unique(['provider', 'provider_reference']);
    table.index(['order_id', 'status']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('payments');
}
