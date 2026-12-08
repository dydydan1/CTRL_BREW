import knex from 'knex';
import { env } from './env.js';

export function createDatabase(overrides = {}) {
  return knex({
    client: 'mysql2',
    connection: {
      host: env.DB_HOST,
      port: env.DB_PORT,
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME,
      // All timestamps are stored and read as UTC; business logic converts to Asia/Manila.
      timezone: 'Z',
      dateStrings: false,
      charset: 'utf8mb4',
      ssl: env.DB_SSL ? { rejectUnauthorized: true } : undefined,
      allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL,
      ...overrides,
    },
    pool: {
      min: 0,
      max: env.DB_POOL_MAX,
      afterCreate(connection, done) {
        connection.query("SET time_zone = '+00:00'", (error) => done(error, connection));
      },
    },
  });
}

export const db = createDatabase();
