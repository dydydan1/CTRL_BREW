import knex from 'knex';

// Brings the test database to the latest migration once, before any test file runs.
export default async function setup() {
  const { default: config } = await import('../knexfile.js');
  const db = knex(config);
  try {
    await db.migrate.latest();
  } finally {
    await db.destroy();
  }
}
