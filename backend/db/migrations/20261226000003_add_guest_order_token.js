// The secret in a guest's status link. Only guest orders have one.
export async function up(knex) {
  await knex.schema.alterTable('orders', (table) => {
    table.string('guest_token', 32).nullable().unique();
  });
}

export async function down(knex) {
  await knex.schema.alterTable('orders', (table) => {
    table.dropColumn('guest_token');
  });
}
