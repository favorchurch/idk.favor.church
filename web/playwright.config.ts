import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  webServer: { command: 'pnpm dev --host 127.0.0.1', url: 'http://127.0.0.1:5184', reuseExistingServer: true },
  use: { headless: true, launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } },
  workers: 1,
});
