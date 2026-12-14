import { timestamps } from '../columns.js';

export async function up(knex) {
  // Never deleted: unpublish hides one. A push goes out once, the first time it is published (push_sent_at).
  await knex.schema.createTable('announcements', (table) => {
    table.bigIncrements('id');
    table.string('title', 100).notNullable();
    table.text('body').notNullable();
    table.enu('kind', ['shop_update', 'event', 'new_product', 'important_notice']).notNullable();
    table.string('image_url', 2048).nullable();
    table.enu('status', ['draft', 'scheduled', 'published', 'unpublished']).notNullable().defaultTo('draft');
    table.datetime('publish_at', { precision: 3 }).nullable();
    table.datetime('published_at', { precision: 3 }).nullable();
    table.boolean('send_push').notNullable().defaultTo(false);
    table.datetime('push_sent_at', { precision: 3 }).nullable();
    timestamps(knex, table);
    table.index(['status', 'publish_at']);
    table.index(['status', 'published_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('announcements');
}
