import { createdAt } from '../columns.js';

export async function up(knex) {
  await knex.schema.createTable('audit_logs', (table) => {
    table.bigIncrements('id');
    // NULL for actions taken by the system itself (scheduled jobs, webhooks).
    table.bigInteger('actor_user_id').unsigned().nullable().references('users.id').onDelete('RESTRICT');
    table.string('actor_role', 32).notNullable();
    table.string('action', 64).notNullable();
    table.string('entity_type', 64).notNullable();
    table.string('entity_id', 64).nullable();
    table.json('metadata').nullable();
    table.string('ip_address', 45).nullable();
    table.string('request_id', 64).nullable();
    createdAt(knex, table);
    table.index(['entity_type', 'entity_id']);
    table.index(['actor_user_id', 'created_at']);
    table.index('created_at');
  });
}

export async function down(knex) {
  await knex.schema.dropTable('audit_logs');
}
