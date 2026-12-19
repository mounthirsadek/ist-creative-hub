import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests run against the real API (http://localhost:4000 by default, proxied through the web app).
 * The web server must listen on :3000 because the API validates the Origin header against WEB_ORIGIN.
 *
 * Chromium is expected to be preinstalled. If this @playwright/test version cannot find its own build,
 * the preinstalled binary is used (override with PW_CHROMIUM_PATH).
 */
const fallbackChromium = process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
const executablePath = process.env.PW_CHROMIUM_PATH ?? (process.env.PW_USE_SYSTEM_CHROMIUM === '1' && existsSync(fallbackChromium) ? fallbackChromium : undefined);

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
    locale: 'en-GB',
    timezoneId: 'Asia/Dubai',
    viewport: { width: 1440, height: 900 },
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: process.env.E2E_WEB_COMMAND ?? 'pnpm build && pnpm start',
    url: 'http://localhost:3000/healthz',
    reuseExistingServer: true,
    timeout: 240_000,
  },
});
