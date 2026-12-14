import knex from 'knex';
import { beforeAll } from 'vitest';

// Failed-login counts live in the database, so each test file starts without leftovers from earlier files or runs.
beforeAll(async () => {
  const { default: config } = await import('../knexfile.js');
  const db = knex(config);
  try {
    await db('login_throttles').del();
    await db('special_days').del();
  } finally {
    await db.destroy();
  }
});
