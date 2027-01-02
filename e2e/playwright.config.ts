import { defineConfig } from "@playwright/test";

// E2E_PORT names a server that is already running; without it the tests build and start their own.
const port = process.env.E2E_PORT ?? "8799";
export default defineConfig({
  testDir: ".",
  timeout: 45_000,
  fullyParallel: true,
  workers: 3,
  reporter: [["list"]],
  outputDir: "../test-results",
  use: { actionTimeout: 6000, baseURL: `http://127.0.0.1:${port}`, viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  ...(process.env.E2E_PORT ? {} : { webServer: { command: `PORT=${port} node scripts/dev.mjs --build`, cwd: "..", url: `http://127.0.0.1:${port}/slides/`, reuseExistingServer: true, timeout: 120_000 } }),
});
