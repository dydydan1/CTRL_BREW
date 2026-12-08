import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Tests run against the MySQL test database from docker-compose.yml.
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DB_HOST: process.env.TEST_DB_HOST ?? '127.0.0.1',
      DB_PORT: process.env.TEST_DB_PORT ?? '3306',
      DB_USER: process.env.TEST_DB_USER ?? 'ctrl_brew',
      DB_PASSWORD: process.env.TEST_DB_PASSWORD ?? 'ctrl_brew',
      DB_NAME: process.env.TEST_DB_NAME ?? 'ctrl_brew_test',
      DB_ALLOW_PUBLIC_KEY_RETRIEVAL: 'true',
      CORS_ORIGINS: 'http://localhost:5173',
      RATE_LIMIT_MAX: '1000',
    },
  },
});
