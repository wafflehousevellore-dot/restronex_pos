import { defineConfig, devices } from "@playwright/test";
import { resolvePlaywrightEnv } from "./tests/helpers/env";

const resolved = resolvePlaywrightEnv();

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.PLAYWRIGHT_RETRIES ? Number(process.env.PLAYWRIGHT_RETRIES) : 1,
  workers: process.env.PLAYWRIGHT_WORKERS ? Number(process.env.PLAYWRIGHT_WORKERS) : 1,
  timeout: 60_000,
  expect: {
    timeout: 12_000,
  },
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
    ["json", { outputFile: "test-results/results.json" }],
  ],
  use: {
    baseURL: resolved.baseUrl,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    ignoreHTTPSErrors: false,
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        // Opt-in workaround for a local DNS resolver that blocks a third-party host (e.g.
        // PLAYWRIGHT_HOST_RESOLVER_RULES="MAP cdn.protect.clerk.com 34.212.89.198").
        // Does not relax any assertion: the request must still succeed.
        ...(process.env.PLAYWRIGHT_HOST_RESOLVER_RULES
          ? { launchOptions: { args: [`--host-resolver-rules=${process.env.PLAYWRIGHT_HOST_RESOLVER_RULES}`] } }
          : {}),
      },
    },
    {
      name: "firefox",
      grep: /@cross-browser/,
      use: {
        ...devices["Desktop Firefox"],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "webkit",
      grep: /@cross-browser/,
      use: {
        ...devices["Desktop Safari"],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "tablet-chromium",
      testMatch: /responsive\/.*\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1024, height: 768 },
      },
    },
    {
      name: "mobile-chromium",
      testMatch: /(responsive\/.*\.spec\.ts|.*\.mobile\.spec\.ts)/,
      grep: /@mobile/,
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
  ...(process.env.PLAYWRIGHT_START_SERVER === "true"
    ? {
        webServer: {
          command: "npm run start -- -p 3001",
          url: `${resolved.baseUrl}/api/health`,
          reuseExistingServer: true,
          timeout: 120_000,
        },
      }
    : {}),
});
