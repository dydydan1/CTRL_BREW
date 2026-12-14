import { timestamps } from '../columns.js';

export async function up(knex) {
  // product_id null = a rating of the whole ordering experience. Reviews are never edited or deleted by customers.
  await knex.schema.createTable('reviews', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('RESTRICT');
    table.bigInteger('order_id').unsigned().notNullable().references('orders.id').onDelete('RESTRICT');
    table.bigInteger('product_id').unsigned().nullable().references('products.id').onDelete('RESTRICT');
    // 0 for the experience rating, else the product id, so MySQL's unique key also stops duplicate experience ratings.
    table.bigInteger('target_key').unsigned().notNullable();
    table.tinyint('rating').unsigned().notNullable();
    table.text('comment').nullable();
    table.enu('status', ['pending', 'approved', 'rejected']).notNullable().defaultTo('pending');
    table.bigInteger('moderated_by').unsigned().nullable().references('users.id').onDelete('RESTRICT');
    table.datetime('moderated_at', { precision: 3 }).nullable();
    table.string('moderation_note', 255).nullable();
    timestamps(knex, table);
    table.unique(['order_id', 'target_key']);
    table.index(['status', 'created_at']);
    table.index(['product_id', 'status']);
    table.index('user_id');
  });
}

export async function down(knex) {
  await knex.schema.dropTable('reviews');
}
