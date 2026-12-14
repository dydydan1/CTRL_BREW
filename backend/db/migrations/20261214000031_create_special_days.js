import { timestamps } from '../columns.js';

// One row per calendar date (Philippine date) that differs from the weekly hours: a holiday closure or special hours.
export async function up(knex) {
  await knex.schema.createTable('special_days', (table) => {
    table.date('day').primary();
    table.boolean('is_open').notNullable().defaultTo(false);
    table.time('open_time');
    table.time('close_time');
    table.string('reason', 255).notNullable();
    table.bigint('created_by').unsigned();
    table.foreign('created_by').references('users.id').onDelete('SET NULL');
    timestamps(knex, table);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('special_days');
}
