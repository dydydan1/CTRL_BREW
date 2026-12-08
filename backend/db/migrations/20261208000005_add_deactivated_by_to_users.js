// Records who deactivated an account. A customer who deactivated their own account
// is reactivated by logging in; an owner's deactivation keeps them out.
export async function up(knex) {
  await knex.schema.alterTable('users', (table) => {
    table.enu('deactivated_by', ['customer', 'owner']).nullable().after('status');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('users', (table) => {
    table.dropColumn('deactivated_by');
  });
}
