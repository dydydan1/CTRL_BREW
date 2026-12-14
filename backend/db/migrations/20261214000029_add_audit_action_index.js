// The owner filters the audit log by action, so it gets an index with the date.
export async function up(knex) {
  await knex.schema.alterTable('audit_logs', (table) => table.index(['action', 'created_at'], 'idx_audit_action_date'));
}

export async function down(knex) {
  await knex.schema.alterTable('audit_logs', (table) => table.dropIndex(['action', 'created_at'], 'idx_audit_action_date'));
}
