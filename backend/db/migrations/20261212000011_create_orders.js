import { createdAt, timestamps } from '../columns.js';

export const ORDER_STATUSES = ['pending', 'confirmed', 'preparing', 'ready_for_pickup', 'completed', 'rejected', 'cancelled'];

export async function up(knex) {
  // One counter row per business day, so order numbers restart each day: 261212-001.
  await knex.schema.createTable('order_counters', (table) => {
    table.date('order_date').primary();
    table.integer('last_number').unsigned().notNullable();
  });

  await knex.schema.createTable('orders', (table) => {
    table.bigIncrements('id');
    table.string('order_number', 20).notNullable().unique();
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('RESTRICT');
    // The name shown to staff, copied at checkout so it never changes under an old order.
    table.string('customer_name', 100).notNullable();
    table.enu('order_type', ['dine_in', 'takeout']).notNullable();
    table.enu('status', ORDER_STATUSES).notNullable().defaultTo('pending');
    // Payment is tracked apart from the order status. Phase 5 extends the values.
    table.string('payment_status', 20).notNullable().defaultTo('unpaid');
    // null = immediate order. UTC.
    table.datetime('scheduled_for', { precision: 3 }).nullable();
    table.integer('subtotal_centavos').unsigned().notNullable();
    table.integer('total_centavos').unsigned().notNullable();
    // Sent by the app; the same value from the same customer returns the same order, never a second one.
    table.string('client_request_id', 36).notNullable();
    timestamps(knex, table);
    table.unique(['user_id', 'client_request_id']);
    table.index(['user_id', 'created_at']);
    table.index(['status', 'created_at']);
  });

  // Names and prices are copied, so later menu changes never rewrite an old order.
  await knex.schema.createTable('order_items', (table) => {
    table.bigIncrements('id');
    table.bigInteger('order_id').unsigned().notNullable().references('orders.id').onDelete('CASCADE');
    table.bigInteger('product_id').unsigned().nullable().references('products.id').onDelete('SET NULL');
    table.string('product_name', 100).notNullable();
    table.smallint('quantity').unsigned().notNullable();
    table.integer('unit_price_centavos').unsigned().notNullable();
    table.integer('line_total_centavos').unsigned().notNullable();
    table.index('order_id');
  });

  await knex.schema.createTable('order_item_options', (table) => {
    table.bigIncrements('id');
    table.bigInteger('order_item_id').unsigned().notNullable().references('order_items.id').onDelete('CASCADE');
    table.string('group_name', 60).notNullable();
    table.string('choice_name', 60).notNullable();
    table.integer('price_delta_centavos').unsigned().notNullable();
    table.index('order_item_id');
  });

  await knex.schema.createTable('order_status_history', (table) => {
    table.bigIncrements('id');
    table.bigInteger('order_id').unsigned().notNullable().references('orders.id').onDelete('CASCADE');
    table.enu('from_status', ORDER_STATUSES).nullable();
    table.enu('to_status', ORDER_STATUSES).notNullable();
    table.bigInteger('actor_user_id').unsigned().nullable().references('users.id').onDelete('SET NULL');
    table.string('actor_role', 20).notNullable();
    table.string('note', 255).nullable();
    createdAt(knex, table);
    table.index(['order_id', 'created_at']);
  });
}

export async function down(knex) {
  for (const name of ['order_status_history', 'order_item_options', 'order_items', 'orders', 'order_counters']) {
    await knex.schema.dropTable(name);
  }
}
