import { defineConfig } from "@playwright/test";
const port = /^[1-9]\d{3,4}$/u.test(process.env.BOUNDER_PLAYWRIGHT_PORT || "") && Number(process.env.BOUNDER_PLAYWRIGHT_PORT) <= 65535 ? Number(process.env.BOUNDER_PLAYWRIGHT_PORT) : 4173;
export default defineConfig({
  testDir: "./tests/browser",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: "chromium",
    // Continuous filmstrip readbacks can stall software WebGL under host pressure.
    // Keep DOM/source traces and the explicit visual QA captures instead.
    trace: {
      mode: "retain-on-failure",
      screenshots: false,
      snapshots: true,
      sources: true,
    },
  },
  webServer: {
    // exec makes Node the runner's direct child. Playwright runs this in its own session, so a runner
    // killed by SIGTERM/SIGKILL never signals it; serve-site exits when its parent pid changes
    // (exitWithParent), which only happens if the shell is not in between.
    command:
      `npm run build && exec node scripts/serve-site.mjs --root _site --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
