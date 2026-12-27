import { defineConfig } from "@playwright/test";

/**
 * The browser test opens the real page in the installed Chrome, which can encode H.264. It has
 * a port of its own, so it never tests a server that was already running for something else.
 */
export default defineConfig({
  testDir: "tests/browser",
  // Too much work for GitHub's machines, so these run on a PC only. Left out here rather than skipped,
  // since the tests are shared out over several machines there and a skipped one would count as a share.
  testIgnore: process.env.CI ? ["liveTempo.spec.ts", "routines.spec.ts"] : [],
  outputDir: "test-results/browser",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  // Drawing without a graphics card takes every core a CI runner has.
  workers: process.env.CI ? 1 : 3,
  use: {
    baseURL: "http://127.0.0.1:5191",
    channel: "chrome",
    viewport: { width: 800, height: 450 },
    // The plainest location and small shadows, so a machine without a graphics card can keep up.
    storageState: {
      cookies: [],
      origins: [{
        origin: "http://127.0.0.1:5191",
        localStorage: [
          { name: "juggling.location", value: "studio" },
          { name: "juggling.fullShadows", value: "false" },
        ],
      }],
    },
    screenshot: "only-on-failure",
    launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  },
  webServer: {
    command: "node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5191 --strictPort --bypass-lock",
    url: "http://127.0.0.1:5191",
  },
});
