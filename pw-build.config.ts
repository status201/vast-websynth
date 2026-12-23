import { defineConfig, devices } from '@playwright/test';

/**
 * The browser tests of the app **as shipped**: `npm run build`, then
 * `npm run e2e:build`. The main suite drives the dev server, which relaxes the
 * Content Security Policy, registers no service worker and serves unbundled
 * modules — so what only the build has is tested here, in Chromium and Firefox
 * (specs/recipes/write-a-test.md → "The build suite").
 *
 * It serves the `dist/` that is there and never builds: a stale one tests stale code.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.build.ts',
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS) || 2,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    // Not `localhost`: that is two addresses, the server listens on one, and Firefox
    // sometimes asks the other.
    baseURL: 'http://127.0.0.1:4173',
    trace: 'on-first-retry',
    colorScheme: 'dark',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'npx vite preview --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
