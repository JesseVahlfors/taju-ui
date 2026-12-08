import { defineConfig } from "@playwright/test";

const installedChrome = process.platform === "win32";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.pw.ts",
  reporter: "list",
  projects: [
    {
      name: installedChrome ? "Google Chrome" : "Chromium headless shell",
      use: {
        browserName: "chromium",
        channel: installedChrome ? "chrome" : undefined,
        headless: true,
        serviceWorkers: "block",
        trace: "retain-on-failure",
      },
    },
  ],
});
