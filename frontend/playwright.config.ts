import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://localhost:5173",
    headless: true,
    extraHTTPHeaders: {
      Origin: new URL(process.env.E2E_BASE_URL || "http://localhost:5173")
        .origin,
    },
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
      args: process.env.E2E_CHROMIUM_ARGS
        ? JSON.parse(process.env.E2E_CHROMIUM_ARGS)
        : [],
    },
    trace: "retain-on-failure",
  },
  reporter: "list",
});
