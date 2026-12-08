import { timestamps } from '../columns.js';

export async function up(knex) {
  await knex.schema.createTable('users', (table) => {
    table.bigIncrements('id');
    table.integer('role_id').unsigned().notNullable().references('roles.id').onDelete('RESTRICT');
    table.string('full_name', 120).notNullable();
    // Case-insensitive collation makes the unique key treat Juan@x.com and juan@x.com as the same.
    table.string('email', 254).notNullable().unique();
    table.datetime('email_verified_at', { precision: 3 }).nullable();
    // Nullable because staff accounts may be created without one; registration requires it for customers.
    table.string('mobile_number', 20).nullable().unique();
    table.datetime('mobile_verified_at', { precision: 3 }).nullable();
    table.string('password_hash', 255).notNullable();
    table.enu('status', ['active', 'deactivated', 'restricted', 'deletion_requested', 'anonymised'])
      .notNullable().defaultTo('active');
    table.enu('preferred_language', ['en', 'fil']).notNullable().defaultTo('en');
    table.string('profile_photo_url', 2048).nullable();
    table.datetime('last_login_at', { precision: 3 }).nullable();
    timestamps(knex, table);
    table.index(['role_id', 'status']);
  });

  await knex.schema.createTable('customer_profiles', (table) => {
    table.bigInteger('user_id').unsigned().primary().references('users.id').onDelete('RESTRICT');
    // Cache of the points ledger (Phase 6). Unsigned so a bug can never store a negative balance.
    table.integer('points_balance').unsigned().notNullable().defaultTo(0);
    table.boolean('nearby_promotions_opt_in').notNullable().defaultTo(false);
    table.datetime('nearby_promotions_opt_in_at', { precision: 3 }).nullable();
    table.enu('location_permission_state', ['unknown', 'denied', 'foreground', 'background'])
      .notNullable().defaultTo('unknown');
    timestamps(knex, table);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('customer_profiles');
  await knex.schema.dropTable('users');
}
