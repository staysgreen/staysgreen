import { defineConfig, devices } from "@playwright/test";

/**
 * E2E tests for the full stack (dashboard + statuspage + API).
 * Defaults target a local `pnpm dev` stack; point the URLs at any running
 * environment (e.g. the dev server) via env vars.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  fullyParallel: false, // one shared flow, ordered steps
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_DASHBOARD_URL ?? "http://localhost:3001",
    ...devices["Desktop Chrome"],
  },
});
