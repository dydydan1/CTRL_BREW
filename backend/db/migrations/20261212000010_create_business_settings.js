import { timestamps } from '../columns.js';

export async function up(knex) {
  // One row only (id is always 1): the shop-wide settings.
  await knex.schema.createTable('business_settings', (table) => {
    table.tinyint('id').unsigned().primary();
    table.string('business_name', 100).notNullable();
    table.string('timezone', 64).notNullable();
    // Scheduled orders must be at least this far ahead, and no further than max_days_ahead.
    table.smallint('min_lead_minutes').unsigned().notNullable();
    table.smallint('max_days_ahead').unsigned().notNullable();
    timestamps(knex, table);
  });
  await knex('business_settings').insert({
    id: 1, business_name: 'Top G Fog and Brew', timezone: 'Asia/Manila', min_lead_minutes: 30, max_days_ahead: 7,
  });

  // One row per weekday (0 = Sunday ... 6 = Saturday), one opening window per day, in the business timezone.
  await knex.schema.createTable('operating_hours', (table) => {
    table.tinyint('weekday').unsigned().primary();
    table.boolean('is_open').notNullable().defaultTo(false);
    table.time('open_time');
    table.time('close_time');
    timestamps(knex, table);
  });
  // Placeholder hours until the owner sets the real ones.
  await knex('operating_hours').insert(
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, is_open: true, open_time: '08:00:00', close_time: '20:00:00' })),
  );
}

export async function down(knex) {
  await knex.schema.dropTable('operating_hours');
  await knex.schema.dropTable('business_settings');
}
