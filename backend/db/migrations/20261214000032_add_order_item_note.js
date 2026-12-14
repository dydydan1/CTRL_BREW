// A short instruction the customer writes for one order line (for example "less ice"). Copied as typed; the shop reads it in the queue.
export async function up(knex) {
  await knex.schema.alterTable('order_items', (table) => {
    table.string('note', 140).nullable().after('line_total_centavos');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('order_items', (table) => {
    table.dropColumn('note');
  });
}
