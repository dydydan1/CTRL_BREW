import { timestamps } from '../columns.js';

export async function up(knex) {
  // Rewards are never deleted: past redemptions point at them. Turn one off with is_available.
  await knex.schema.createTable('rewards', (table) => {
    table.bigIncrements('id');
    table.string('name', 100).notNullable().unique();
    table.text('description').nullable();
    table.string('image_url', 2048).nullable();
    table.integer('required_points').unsigned().notNullable();
    table.boolean('is_available').notNullable().defaultTo(true);
    timestamps(knex, table);
    table.index(['is_available', 'required_points']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('rewards');
}
