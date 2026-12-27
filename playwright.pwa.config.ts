import { defineConfig, devices } from '@playwright/test';

// Phase 6: the installable phone / tablet app (dist-pwa) in Chrome with phone
// and tablet screens. Build first: PWA_CONNECT_EXTRA="http://127.0.0.1:54321 ws://127.0.0.1:54321" npm run build:pwa
const chrome = { executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] };

export default defineConfig({
  testDir: 'tests/pwa',
  timeout: 120_000,
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4173/', launchOptions: chrome, serviceWorkers: 'allow' },
  webServer: {
    command: 'npx vite preview -c vite.pwa.config.mts --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173/',
    reuseExistingServer: true,
    timeout: 60_000,
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], launchOptions: chrome } },
    { name: 'iphone-size', use: { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, launchOptions: chrome } },
    { name: 'tablet', use: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, launchOptions: chrome } },
  ],
});
