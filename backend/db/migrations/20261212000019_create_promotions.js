import { timestamps } from '../columns.js';

export async function up(knex) {
  // Promotions are never deleted: past orders point at them. Pause one with is_active.
  await knex.schema.createTable('promotions', (table) => {
    table.bigIncrements('id');
    table.string('title', 100).notNullable();
    table.text('description').nullable();
    table.string('image_url', 2048).nullable();
    table.enu('offer_type', ['percentage', 'fixed_amount', 'free_item']).notNullable();
    // Only the column that matches offer_type is filled.
    table.tinyint('percent_off').unsigned().nullable();
    table.integer('amount_off_centavos').unsigned().nullable();
    table.bigInteger('free_product_id').unsigned().nullable().references('products.id').onDelete('RESTRICT');
    table.enu('redemption_method', ['automatic', 'code']).notNullable();
    // Stored in capitals; MySQL compares it without caring about case.
    table.string('code', 30).nullable().unique();
    table.integer('min_purchase_centavos').unsigned().notNullable().defaultTo(0);
    table.enu('audience', ['all', 'new', 'returning', 'loyal']).notNullable().defaultTo('all');
    // Loyal = this many completed orders or more; the owner chooses the number per promotion.
    table.smallint('loyal_min_orders').unsigned().nullable();
    table.enu('visibility', ['general', 'nearby']).notNullable().defaultTo('general');
    table.datetime('starts_at', { precision: 3 }).notNullable();
    table.datetime('ends_at', { precision: 3 }).notNullable();
    // The owner's pause switch. The schedule still has to allow it.
    table.boolean('is_active').notNullable().defaultTo(true);
    timestamps(knex, table);
    table.index(['is_active', 'starts_at', 'ends_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('promotions');
}
