export async function up(knex) {
  await knex.schema.alterTable('payments', (table) => {
    // Xendit's payment id (py-...), needed later to refund. Filled when the payment succeeds.
    table.string('provider_payment_id', 100).nullable();
    table.string('checkout_url', 2048).nullable();
    // A GCash or Maya payment request expires 15 minutes after it is made (Xendit docs).
    table.datetime('expires_at', { precision: 3 }).nullable();
    table.string('failure_code', 60).nullable();
  });
}

export async function down(knex) {
  await knex.schema.alterTable('payments', (table) => {
    table.dropColumn('provider_payment_id');
    table.dropColumn('checkout_url');
    table.dropColumn('expires_at');
    table.dropColumn('failure_code');
  });
}
