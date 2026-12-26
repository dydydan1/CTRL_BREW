// Where to send a guest's receipt. Cleared as soon as the receipt is sent.
export async function up(knex) {
  await knex.schema.alterTable('orders', (table) => {
    table.string('guest_email', 254).nullable();
  });
}

export async function down(knex) {
  await knex.schema.alterTable('orders', (table) => {
    table.dropColumn('guest_email');
  });
}
