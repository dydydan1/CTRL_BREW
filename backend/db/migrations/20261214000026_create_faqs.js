import { timestamps } from '../columns.js';

export async function up(knex) {
  // FAQs hold no history, so the owner can really delete them. is_published hides one without losing it.
  await knex.schema.createTable('faqs', (table) => {
    table.bigIncrements('id');
    table.string('question', 255).notNullable();
    table.text('answer').notNullable();
    table.integer('sort_order').unsigned().notNullable().defaultTo(0);
    table.boolean('is_published').notNullable().defaultTo(true);
    timestamps(knex, table);
    table.index(['is_published', 'sort_order']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('faqs');
}
