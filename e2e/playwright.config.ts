import { load } from '../testkit/agentloft.mjs'

const { defineConfig, devices }: typeof import('@playwright/test') = await load('client/node_modules/@playwright/test/index.mjs')

export default defineConfig({
  testDir: '.',
  testMatch: process.env.PICTURE ? '*.picture.ts' : '*.spec.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: 0,
  reporter: 'list',
  use: { trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // No trace in WebKit: filming the window leaves surfaces behind in a Mac's WindowServer until it aborts and the login session ends.
    { name: 'webkit', use: { ...devices['Desktop Safari'], trace: 'off' } },
  ],
})
