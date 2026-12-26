import { timestamps } from '../columns.js';

// A QR code's destination: one row per table or the counter. The token is what the QR code carries; it is random and never reused.
export async function up(knex) {
  await knex.schema.createTable('service_points', (table) => {
    table.bigIncrements('id').unsigned().primary();
    table.string('kind', 10).notNullable();
    table.string('label', 40).notNullable();
    table.string('token', 64).notNullable().unique();
    table.boolean('is_active').notNullable().defaultTo(true);
    table.bigint('created_by').unsigned();
    table.foreign('created_by').references('users.id').onDelete('SET NULL');
    timestamps(knex, table);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('service_points');
}
