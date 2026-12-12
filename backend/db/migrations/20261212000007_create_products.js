import { timestamps } from '../columns.js';

export async function up(knex) {
  await knex.schema.createTable('products', (table) => {
    table.bigIncrements('id');
    table.bigInteger('category_id').unsigned().notNullable().references('categories.id').onDelete('RESTRICT');
    table.string('name', 100).notNullable();
    table.text('description').nullable();
    table.string('image_url', 2048).nullable();
    // Integer centavos (PHP 120.50 is 12050). The backend alone decides what a customer pays.
    table.integer('base_price_centavos').unsigned().notNullable();
    // Switched by hand. An unavailable product shows on the menu as sold out and cannot be ordered.
    table.boolean('is_available').notNullable().defaultTo(true);
    // Soft delete: old orders keep pointing at the product.
    table.datetime('archived_at', { precision: 3 }).nullable();
    timestamps(knex, table);
    table.index(['category_id', 'archived_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('products');
}
