import { createdAt, timestamps } from '../columns.js';

export async function up(knex) {
  await knex.schema.createTable('refresh_tokens', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('CASCADE');
    // SHA-256 hex of the token. The token itself is never stored.
    table.specificType('token_hash', 'CHAR(64)').notNullable().unique();
    table.datetime('expires_at', { precision: 3 }).notNullable();
    table.datetime('revoked_at', { precision: 3 }).nullable();
    table.bigInteger('replaced_by_id').unsigned().nullable().references('refresh_tokens.id').onDelete('SET NULL');
    table.string('user_agent', 255).nullable();
    table.string('ip_address', 45).nullable();
    createdAt(knex, table);
    table.index(['user_id', 'revoked_at']);
  });

  await knex.schema.createTable('verification_codes', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('CASCADE');
    table.enu('purpose', ['email_verification', 'email_change', 'password_reset', 'mobile_change']).notNullable();
    table.specificType('code_hash', 'CHAR(64)').notNullable();
    // The pending new email or mobile number, applied only after the code is confirmed.
    table.string('new_value', 254).nullable();
    table.datetime('expires_at', { precision: 3 }).notNullable();
    table.datetime('consumed_at', { precision: 3 }).nullable();
    table.tinyint('attempt_count').unsigned().notNullable().defaultTo(0);
    createdAt(knex, table);
    table.index(['user_id', 'purpose', 'consumed_at']);
  });

  await knex.schema.createTable('account_deletion_requests', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('RESTRICT');
    table.enu('status', ['pending', 'completed', 'cancelled', 'rejected']).notNullable().defaultTo('pending');
    table.text('reason').nullable();
    table.datetime('requested_at', { precision: 3 }).notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP(3)'));
    table.bigInteger('processed_by').unsigned().nullable().references('users.id').onDelete('RESTRICT');
    table.datetime('processed_at', { precision: 3 }).nullable();
    table.text('notes').nullable();
    timestamps(knex, table);
    table.index(['status', 'requested_at']);
    table.index('user_id');
  });

  await knex.schema.createTable('push_devices', (table) => {
    table.bigIncrements('id');
    table.bigInteger('user_id').unsigned().notNullable().references('users.id').onDelete('CASCADE');
    table.string('push_token', 255).notNullable().unique();
    table.enu('platform', ['android', 'ios']).notNullable();
    table.datetime('last_seen_at', { precision: 3 }).notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP(3)'));
    createdAt(knex, table);
    table.index('user_id');
  });
}

export async function down(knex) {
  await knex.schema.dropTable('push_devices');
  await knex.schema.dropTable('account_deletion_requests');
  await knex.schema.dropTable('verification_codes');
  await knex.schema.dropTable('refresh_tokens');
}
