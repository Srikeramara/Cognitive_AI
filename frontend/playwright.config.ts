/**
 * Browser end-to-end suite. Each run gets an isolated backend + database (reseeded in global setup),
 * so tests never touch development data. Parallel runners can use different ports/databases:
 *   E2E_DB=pathwise_e2e_admin E2E_API_PORT=8002 E2E_WEB_PORT=4174 npx playwright test e2e/admin
 */
import { defineConfig, devices } from "@playwright/test";

const db = process.env.E2E_DB ?? "pathwise_e2e";
const apiPort = Number(process.env.E2E_API_PORT ?? 8001);
const webPort = Number(process.env.E2E_WEB_PORT ?? 4173);
export const DATABASE_URL = `postgresql+asyncpg://pathwise:pathwise_local_dev@127.0.0.1:5544/${db}`;

process.env.E2E_DATABASE_URL = DATABASE_URL;

export default defineConfig({
  testDir: "./e2e",
  // Separate artefact folders so parallel runners never delete each other's traces.
  outputDir: `test-results/${db}`,
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false, // flows share seeded data; run in order within a file
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  // Failures (only) are kept in <repo>/test-failures with output, context and attachments.
  reporter: [["list"], ["html", { open: "never", outputFolder: `playwright-report/${db}` }], ["./e2e/failure-ledger.ts"]],
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1360, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: [
    {
      command: `../backend/.venv/bin/uvicorn pathwise.main:app --app-dir ../backend/src --port ${apiPort}`,
      url: `http://127.0.0.1:${apiPort}/health/ready`,
      reuseExistingServer: false,
      env: {
        PATHWISE_DATABASE_URL: DATABASE_URL,
        PATHWISE_ENVIRONMENT: "test",
        PATHWISE_AI_PROVIDER: "disabled", // end-to-end runs never call a real model
        PATHWISE_LOG_DIR: `test-results/logs-${db}`,
        PATHWISE_STORAGE_DIR: `test-results/storage-${db}`,
      },
      timeout: 60_000,
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${webPort}`,
      url: `http://127.0.0.1:${webPort}/login`,
      reuseExistingServer: false,
      env: { PATHWISE_API_URL: `http://127.0.0.1:${apiPort}`, PATHWISE_WEB_PORT: String(webPort) },
      timeout: 60_000,
    },
  ],
});
