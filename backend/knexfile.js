import { env } from './src/config/env.js';

// Used by the Knex CLI (npm run migrate:*) and by the test setup.
export default {
  client: 'mysql2',
  connection: {
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    timezone: 'Z',
    charset: 'utf8mb4',
    ssl: env.DB_SSL ? { rejectUnauthorized: true } : undefined,
    allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL,
  },
  pool: {
    min: 0,
    max: 2,
    afterCreate(connection, done) {
      connection.query("SET time_zone = '+00:00'", (error) => done(error, connection));
    },
  },
  migrations: {
    directory: './db/migrations',
    tableName: 'knex_migrations',
    loadExtensions: ['.js'],
    stub: './db/migration.stub',
  },
};
