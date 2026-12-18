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
    // Cross-browser: the same mocked flow on Firefox (Gecko) and WebKit (Safari engine) at iPhone SE size.
    { name: 'firefox', testMatch: /mocked\..*\.spec\.ts/, use: { ...devices['Desktop Firefox'], viewport: { width: 375, height: 667 } } },
    { name: 'webkit', testMatch: /mocked\..*\.spec\.ts/, use: { ...devices['iPhone SE'] } },
  ],
  webServer: {
    command: 'npm run dev -- --port 5173 --strictPort',
    cwd: '../frontend',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
