import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './test',
  fullyParallel: true,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4177',
    browserName: 'chromium',
    viewport: { width: 1340, height: 850 },
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH },
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4177 --strictPort',
    url: 'http://127.0.0.1:4177',
    reuseExistingServer: !process.env.CI,
    env: {
      VITE_API_URL: 'http://localhost:4100',
      VITE_SUPABASE_URL: 'http://localhost:4189',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
    },
  },
});
