import { defineConfig, devices } from '@playwright/test';

// End-to-end flows against the running web (:3600) and API (:4600). The flows write to the
// development database (a distribution, a promise, a verification), so they run one at a time.
// Start the web first (`pnpm dev`); the config reuses it and starts one only when none is running.
// PW_CHANNEL=chrome runs the installed Google Chrome instead of Playwright's own Chromium.
const channel = process.env.PW_CHANNEL || undefined;

export default defineConfig({
  testDir: './e2e',
  testIgnore: ['screens/**'],
  globalSetup: './e2e/global-setup.ts',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3600',
    trace: 'retain-on-failure',
    navigationTimeout: 120_000,
    actionTimeout: 30_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:3600/robots.txt',
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
