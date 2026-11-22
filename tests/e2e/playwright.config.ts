import { defineConfig, devices } from '@playwright/test';

// The whole platform is served behind the APISIX gateway (deploy/compose): SPA on /, Keycloak on /auth.
const baseURL = process.env.NABD_BASE_URL ?? 'http://localhost:8000';

export default defineConfig({
  testDir: './specs',
  // The scenarios share one stateful platform (simulator fleet, interventions): run them one after another.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    locale: 'fr-FR',
    timezoneId: 'Africa/Tunis',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
