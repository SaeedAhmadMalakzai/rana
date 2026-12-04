import { defineConfig } from '@playwright/test';

// Screenshots of every page at 1440 and 390 px into screenshots/<width>/ (git-ignored), for the
// side-by-side check against design/canvas. Read-only: it signs in but never submits a form.
// PW_CHANNEL=chrome runs the installed Google Chrome instead of Playwright's own Chromium.
const channel = process.env.PW_CHANNEL || undefined;

export default defineConfig({
  testDir: './e2e/screens',
  timeout: 600_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3600',
    navigationTimeout: 120_000,
    channel,
  },
  projects: [
    { name: '1440', use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
    { name: '390', use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  ],
});
