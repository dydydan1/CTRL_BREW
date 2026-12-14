// Reports filter by date, so each date column they use gets an index (completed orders are found through order_status_history).
export async function up(knex) {
  await knex.schema.alterTable('order_status_history', (table) => table.index(['to_status', 'created_at'], 'idx_osh_status_date'));
  await knex.schema.alterTable('refunds', (table) => table.index(['status', 'refunded_at'], 'idx_refunds_status_refunded'));
  await knex.schema.alterTable('payments', (table) => table.index(['status', 'paid_at'], 'idx_payments_status_paid'));
  await knex.schema.alterTable('orders', (table) => table.index('created_at', 'idx_orders_created'));
  await knex.schema.alterTable('points_transactions', (table) => table.index(['type', 'created_at'], 'idx_points_type_date'));
  await knex.schema.alterTable('reward_redemptions', (table) => table.index(['status', 'redeemed_at'], 'idx_redemptions_status_redeemed'));
  await knex.schema.alterTable('users', (table) => table.index('created_at', 'idx_users_created'));
}

export async function down(knex) {
  await knex.schema.alterTable('users', (table) => table.dropIndex('created_at', 'idx_users_created'));
  await knex.schema.alterTable('reward_redemptions', (table) => table.dropIndex(['status', 'redeemed_at'], 'idx_redemptions_status_redeemed'));
  await knex.schema.alterTable('points_transactions', (table) => table.dropIndex(['type', 'created_at'], 'idx_points_type_date'));
  await knex.schema.alterTable('orders', (table) => table.dropIndex('created_at', 'idx_orders_created'));
  await knex.schema.alterTable('payments', (table) => table.dropIndex(['status', 'paid_at'], 'idx_payments_status_paid'));
  await knex.schema.alterTable('refunds', (table) => table.dropIndex(['status', 'refunded_at'], 'idx_refunds_status_refunded'));
  await knex.schema.alterTable('order_status_history', (table) => table.dropIndex(['to_status', 'created_at'], 'idx_osh_status_date'));
}
