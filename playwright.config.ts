import { defineConfig, devices } from "@playwright/test";
import os from "node:os";
import path from "node:path";

const port = 8799;
export default defineConfig({
  testDir: "e2e",
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${port}`, trace: "off", locale: "ru-RU", timezoneId: "Europe/Moscow" },
  projects: [
    { name: "iphone", use: { ...devices["iPhone 13"], browserName: "chromium" } },
    { name: "android", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `node dist/server/index.js`,
    port,
    reuseExistingServer: false,
    env: { PORT: String(port), DATA_DIR: path.join(os.tmpdir(), `jarvis-e2e-${Date.now()}`), WEATHER_ENABLED: "false", LOG_LEVEL: "warn" },
  },
});
