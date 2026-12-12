import { createdAt } from '../columns.js';

export async function up(knex) {
  // The title is copied so an order keeps showing what was applied even if the promotion changes.
  await knex.schema.alterTable('orders', (table) => {
    table.integer('discount_centavos').unsigned().notNullable().defaultTo(0);
    table.bigInteger('promotion_id').unsigned().nullable().references('promotions.id').onDelete('RESTRICT');
    table.string('promotion_title', 100).nullable();
  });

  // One row per order that used a promotion: the record behind campaign performance.
  await knex.schema.createTable('promotion_usages', (table) => {
    table.bigIncrements('id');
    table.bigInteger('promotion_id').unsigned().notNullable().references('promotions.id').onDelete('RESTRICT');
    table.bigInteger('order_id').unsigned().notNullable().unique().references('orders.id').onDelete('CASCADE');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('RESTRICT');
    table.integer('discount_centavos').unsigned().notNullable();
    createdAt(knex, table);
    table.index(['promotion_id', 'created_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('promotion_usages');
  await knex.schema.alterTable('orders', (table) => {
    table.dropForeign('promotion_id');
    table.dropColumn('promotion_id');
    table.dropColumn('promotion_title');
    table.dropColumn('discount_centavos');
  });
}
