import { createdAt } from '../columns.js';

export async function up(knex) {
  // A customer's confirmed choice of a reward. Points are held while it is active and deducted when staff scan it.
  await knex.schema.createTable('reward_redemptions', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('RESTRICT');
    table.bigInteger('reward_id').unsigned().notNullable().references('rewards.id').onDelete('RESTRICT');
    // Copied at confirmation, so a later price change does not change this redemption.
    table.integer('points').unsigned().notNullable();
    table.enu('status', ['active', 'redeemed', 'expired', 'cancelled']).notNullable().defaultTo('active');
    table.datetime('expires_at', { precision: 3 }).notNullable();
    createdAt(knex, table);
    table.datetime('redeemed_at', { precision: 3 }).nullable();
    table.bigInteger('redeemed_by').unsigned().nullable().references('users.id').onDelete('SET NULL');
    table.bigInteger('points_transaction_id').unsigned().nullable().references('points_transactions.id').onDelete('RESTRICT');
    table.index(['user_id', 'status', 'expires_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('reward_redemptions');
}
