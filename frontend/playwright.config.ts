import { defineConfig, devices } from '@playwright/test';

// Runs against a real backend started by e2e/stack.sh (API on E2E_API_PORT) and a production
// build of this app. Nothing is mocked: these are the flows a person performs.
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3201);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, grepInvert: /@mobile/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@mobile/ },
  ],
  webServer: {
    command: `pnpm exec next start --port ${WEB_PORT}`,
    port: WEB_PORT,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
