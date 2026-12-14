// Failed password attempts per email address (a hash, not the address), whether or not the account exists,
// so a locked response never reveals which emails are registered.
export async function up(knex) {
  await knex.schema.createTable('login_throttles', (table) => {
    table.string('email_hash', 64).primary();
    table.smallint('failed_count').unsigned().notNullable().defaultTo(0);
    table.datetime('window_started_at', { precision: 3 }).notNullable();
    table.datetime('locked_until', { precision: 3 }).nullable();
    table.index('window_started_at');
  });
}

export async function down(knex) {
  await knex.schema.dropTable('login_throttles');
}
