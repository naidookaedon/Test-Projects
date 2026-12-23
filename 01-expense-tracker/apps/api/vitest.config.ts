import { defineConfig } from 'vitest/config';

const testDatabaseUrl =
  process.env['TEST_DATABASE_URL'] ?? 'postgresql://postgres:postgres@localhost:5432/expenses_test';

export default defineConfig({
  test: {
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: testDatabaseUrl,
      JWT_SECRET: 'test-secret-that-is-at-least-32-characters-long',
      WEB_ORIGIN: 'http://localhost:5173',
    },
    globalSetup: ['./src/test/global-setup.ts'],
    // Integration tests share one database, so run files one at a time.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
