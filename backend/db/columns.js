// Shared column definitions so every table stores time the same way (UTC, millisecond precision).

export function timestamps(knex, table) {
  table.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP(3)'));
  table.datetime('updated_at', { precision: 3 }).notNullable()
    .defaultTo(knex.raw('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)'));
}

export function createdAt(knex, table) {
  table.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP(3)'));
}
