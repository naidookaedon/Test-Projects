import { defineConfig, devices } from '@playwright/test';

/**
 * Smoke tests against the production build: the compiled API on :4000 and the
 * built web app served by `vite preview` on :4173, proxying /api like Vercel.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'npm run start -w apps/api',
      url: 'http://localhost:4000/api/health',
      reuseExistingServer: false,
      env: { PORT: '4000', NODE_ENV: 'production', WEB_ORIGIN: 'http://localhost:4173' },
    },
    {
      command: 'npm run preview -w apps/web',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
    },
  ],
});
