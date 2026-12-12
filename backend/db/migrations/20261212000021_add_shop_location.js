export async function up(knex) {
  // Where the shop is, for the nearby-promotion geofence. Empty until the owner sets it.
  await knex.schema.alterTable('business_settings', (table) => {
    table.decimal('latitude', 9, 6).nullable();
    table.decimal('longitude', 9, 6).nullable();
    table.smallint('geofence_radius_meters').unsigned().notNullable().defaultTo(200);
  });
}

export async function down(knex) {
  await knex.schema.alterTable('business_settings', (table) => {
    table.dropColumn('geofence_radius_meters');
    table.dropColumn('longitude');
    table.dropColumn('latitude');
  });
}
