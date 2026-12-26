import { defineConfig, devices } from "@playwright/test";

const URL = "http://localhost:3100";

/** Runs against the built app (`npm run build` first) and the database in .env.local. */
export default defineConfig({
  testDir: "./e2e",
  globalTeardown: "./e2e/teardown.ts",
  workers: 1,
  timeout: 120_000,
  // The database is remote, so one click can take a few seconds.
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: { baseURL: URL },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run start -- -p 3100",
    url: `${URL}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ENFORCE_OPENING_HOURS: "false",
      SIM_SPEED: "1",
      // Blank on purpose: an end-to-end run must never call a paid model.
      OPENROUTER_API_KEY: "",
      OPENROUTER_MODEL: "",
    },
  },
});
