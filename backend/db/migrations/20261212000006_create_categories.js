import { timestamps } from '../columns.js';

export async function up(knex) {
  await knex.schema.createTable('categories', (table) => {
    table.bigIncrements('id');
    // Case-insensitive collation: "Coffee" and "coffee" are the same category.
    table.string('name', 60).notNullable().unique();
    table.integer('sort_order').unsigned().notNullable().defaultTo(0);
    // Inactive categories are hidden from the public menu but keep their products.
    table.boolean('is_active').notNullable().defaultTo(true);
    timestamps(knex, table);
    table.index(['is_active', 'sort_order']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('categories');
}
