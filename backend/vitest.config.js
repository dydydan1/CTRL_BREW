import { defineConfig } from 'vitest/config';

// Tests run against the MySQL test database from docker-compose.yml.
const testEnv = {
  NODE_ENV: 'test',
  UPLOADS_DIR: '/tmp/ctrl-brew-test-uploads',
  LOG_LEVEL: 'silent',
  DB_HOST: process.env.TEST_DB_HOST ?? '127.0.0.1',
  DB_PORT: process.env.TEST_DB_PORT ?? '3306',
  DB_USER: process.env.TEST_DB_USER ?? 'ctrl_brew',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD ?? 'ctrl_brew',
  DB_NAME: process.env.TEST_DB_NAME ?? 'ctrl_brew_test',
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: 'true',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_MAX: '1000',
  AUTH_RATE_LIMIT_MAX: '1000',
  JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-0123',
};

// globalSetup runs in this process, so it needs the same variables as the test workers.
Object.assign(process.env, testEnv);

export default defineConfig({
  test: {
    env: testEnv,
    globalSetup: './tests/globalSetup.js',
    setupFiles: ['./tests/clearThrottles.js'],
    // Test files share one database, so they run one at a time.
    fileParallelism: false,
  },
});
