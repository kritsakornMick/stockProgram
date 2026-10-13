import "./scripts/lib/load-env";

import { defineConfig, devices } from "@playwright/test";

// `npm run test:e2e:prod` sets E2E_PROD=1: the tests run against a production build served by
// `next start` (never an already running server), with the original realtime time bounds.
const prod = process.env.E2E_PROD === "1";

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  // `next dev` compiles each route on first use, so the first visit of a page can be slow.
  timeout: 120_000,
  expect: { timeout: 30_000 },
  // The dev server compiles on first use and the machine is shared with it: keep parallelism modest.
  // The dev database is a small shared instance that stalls for 3 to 8 s in bursts (a Postgres
  // 57014 "statement timeout" on queries that take 3 ms alone; a CPU-only probe query that takes
  // 0.9 s ran 3.4 s once). With 3 workers every run lost a test to it, with 2 about every second
  // run, with 1 worker the suite was green and only 2 minutes slower (it spends its time waiting).
  workers: 1,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: "desktop-chromium",
      testIgnore: /realtime.spec.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile",
      testIgnore: /realtime.spec.ts/,
      use: { ...devices["Pixel 7"] },
    },
    // The realtime tests watch screens that react to every stock change in the database, and they
    // cut the network of a browser. They run alone, after the other projects, so another test's
    // stock changes cannot refresh (or disturb) the screens under test. Their contexts are made
    // by hand, so the device of the project does not matter.
    {
      name: "realtime",
      testMatch: /realtime.spec.ts/,
      dependencies: ["desktop-chromium", "mobile"],
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: prod ? "npm run start" : "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI && !prod,
    timeout: 120_000,
  },
});
