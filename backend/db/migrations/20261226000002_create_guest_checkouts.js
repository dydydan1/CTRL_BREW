import { timestamps } from '../columns.js';

// A guest is a customer user with no login. guest_profiles remembers the phone number, one guest per number.
export async function up(knex) {
  await knex.schema.createTable('guest_profiles', (table) => {
    table.bigInteger('user_id').unsigned().primary().references('users.id').onDelete('RESTRICT');
    table.string('phone_number', 20).notNullable().unique();
    timestamps(knex, table);
  });
  await knex.schema.alterTable('orders', (table) => {
    table.bigInteger('service_point_id').unsigned().nullable();
    table.foreign('service_point_id').references('service_points.id').onDelete('SET NULL');
    table.index(['service_point_id']);
  });
}

export async function down(knex) {
  await knex.schema.alterTable('orders', (table) => {
    table.dropForeign('service_point_id');
    table.dropIndex(['service_point_id']);
    table.dropColumn('service_point_id');
  });
  await knex.schema.dropTable('guest_profiles');
}
