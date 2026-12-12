import { timestamps } from '../columns.js';

export async function up(knex) {
  // A reusable set of choices such as Size, Sugar level or Add-ons.
  await knex.schema.createTable('option_groups', (table) => {
    table.bigIncrements('id');
    table.string('name', 60).notNullable().unique();
    table.enu('selection_type', ['single', 'multiple']).notNullable();
    table.boolean('is_required').notNullable().defaultTo(false);
    // How many choices a customer must and may pick. Single groups always store 0 or 1, and 1.
    table.tinyint('min_select').unsigned().notNullable().defaultTo(0);
    table.tinyint('max_select').unsigned().nullable(); // null = no limit
    timestamps(knex, table);
  });

  await knex.schema.createTable('option_choices', (table) => {
    table.bigIncrements('id');
    table.bigInteger('option_group_id').unsigned().notNullable().references('option_groups.id').onDelete('RESTRICT');
    table.string('name', 60).notNullable();
    // Extra charge in integer centavos, added to the product's base price. Never negative.
    table.integer('price_delta_centavos').unsigned().notNullable().defaultTo(0);
    table.boolean('is_available').notNullable().defaultTo(true);
    table.integer('sort_order').unsigned().notNullable().defaultTo(0);
    timestamps(knex, table);
    table.unique(['option_group_id', 'name']);
  });

  await knex.schema.createTable('product_option_groups', (table) => {
    table.bigInteger('product_id').unsigned().notNullable().references('products.id').onDelete('RESTRICT');
    table.bigInteger('option_group_id').unsigned().notNullable().references('option_groups.id').onDelete('RESTRICT');
    table.integer('sort_order').unsigned().notNullable().defaultTo(0);
    table.primary(['product_id', 'option_group_id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('product_option_groups');
  await knex.schema.dropTable('option_choices');
  await knex.schema.dropTable('option_groups');
}
