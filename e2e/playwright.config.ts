import { defineConfig, devices } from '@playwright/test';

/**
 * - mocked: API and payment provider intercepted in the browser. Deterministic, no backend needed.
 * - sandbox: real backend + PostgreSQL + real payment Sandbox (run with the API up: npm run start:dev).
 */
export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    // Locally runs on the installed Microsoft Edge; CI can set PW_CHANNEL=chromium.
    channel: process.env.PW_CHANNEL ?? 'msedge',
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'mocked',
      testMatch: /mocked\..*\.spec\.ts/,
      // iPhone SE metrics (375x667, touch, mobile UA) on a Chromium engine.
      use: { ...devices['iPhone SE'], defaultBrowserType: 'chromium', channel: process.env.PW_CHANNEL ?? 'msedge' },
    },
    { name: 'layout', testMatch: /layout\.spec\.ts/, use: { ...devices['Desktop Edge'], channel: process.env.PW_CHANNEL ?? 'msedge' } },
    { name: 'sandbox', testMatch: /sandbox\..*\.spec\.ts/, use: { ...devices['Desktop Edge'], channel: process.env.PW_CHANNEL ?? 'msedge' } },
  ],
  webServer: {
    command: 'npm run dev -- --port 5173 --strictPort',
    cwd: '../frontend',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
