import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  use: { channel: 'chrome', baseURL: 'http://127.0.0.1:' + (process.env.SHENANIGANZ_TEST_PORT || '5174') },
  globalSetup: './tests/server.ts',
})
