import { load } from '../testkit/agentloft.mjs'

const { defineConfig, devices }: typeof import('@playwright/test') = await load('client/node_modules/@playwright/test/index.mjs')

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: 0,
  reporter: 'list',
  use: { trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // No pictures in WebKit's trace on a Mac: filming the window leaves surfaces behind in WindowServer until it aborts and the login
    // session ends. The page's snapshots stay.
    { name: 'webkit', use: { ...devices['Desktop Safari'], trace: { mode: 'retain-on-failure', screenshots: process.platform !== 'darwin' } } },
  ],
})
