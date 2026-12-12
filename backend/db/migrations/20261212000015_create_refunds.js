import { timestamps } from '../columns.js';

export async function up(knex) {
  await knex.schema.createTable('refunds', (table) => {
    table.bigIncrements('id');
    table.bigInteger('payment_id').unsigned().notNullable().references('payments.id').onDelete('RESTRICT');
    table.bigInteger('order_id').unsigned().notNullable().references('orders.id').onDelete('RESTRICT');
    table.integer('amount_centavos').unsigned().notNullable();
    table.enu('reason', ['requested_by_customer', 'cancellation', 'duplicate', 'other']).notNullable();
    table.string('note', 255).nullable();
    // Refunded only after the provider confirms (online) or staff hand the cash back (cash).
    table.enu('status', ['pending_refund', 'processing', 'refunded', 'failed']).notNullable().defaultTo('pending_refund');
    table.bigInteger('requested_by').unsigned().nullable().references('users.id').onDelete('SET NULL');
    table.bigInteger('processed_by').unsigned().nullable().references('users.id').onDelete('SET NULL');
    table.string('provider_refund_id', 100).nullable();
    table.string('failure_code', 60).nullable();
    table.datetime('refunded_at', { precision: 3 }).nullable();
    timestamps(knex, table);
    table.index(['payment_id', 'status']);
    table.index(['order_id']);
    table.index(['status', 'created_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('refunds');
}
