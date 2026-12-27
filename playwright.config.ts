import { defineConfig } from "@playwright/test";

const useChromium = process.env.E2E_BROWSER === "chromium";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: "http://127.0.0.1:4180",
    browserName: useChromium ? "chromium" : "firefox",
    launchOptions: useChromium
      ? {}
      : {
          firefoxUserPrefs: {
            "security.sandbox.content.level": 0,
            "gfx.webrender.software": true,
            "dom.ipc.processCount": 1,
          },
        },
    viewport: { width: 1440, height: 960 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run build && python3 -m http.server 4180 --bind 127.0.0.1 --directory out",
    url: "http://127.0.0.1:4180",
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
