import { defineConfig, devices } from "@playwright/test";

// E2E テスト。`npm run test:e2e` で画面をビルドし、本番と同じ server/main.ts を空のデータで起動して確かめる
const PORT = Number(process.env.E2E_PORT ?? 8790);
const screenshotModes = ["on", "off", "only-on-failure"] as const;
type ScreenshotMode = (typeof screenshotModes)[number];
const screenshotMode = process.env.E2E_SCREENSHOT ?? "only-on-failure";

function isScreenshotMode(value: string): value is ScreenshotMode {
  return screenshotModes.some((mode) => mode === value);
}

if (!isScreenshotMode(screenshotMode)) {
  throw new Error(`E2E_SCREENSHOT は ${screenshotModes.join(" / ")} のいずれかを指定してください: ${screenshotMode}`);
}

export default defineConfig({
  testDir: "e2e",
  // vitest（*.test.ts / *.spec.ts を拾う）と混ざらないように別の名前にする
  testMatch: "**/*.e2e.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "ja-JP",
    trace: "retain-on-failure",
    screenshot: screenshotMode,
  },
  projects: [
    { name: "chromium", testIgnore: "**/speed.e2e.ts", use: { ...devices["Desktop Chrome"] } },
    // 速さは、ほかのテストが終わって機械が空いてから測る。記録を取ると遅くなるので取らない
    { name: "speed", testMatch: "**/speed.e2e.ts", dependencies: ["chromium"], use: { ...devices["Desktop Chrome"], trace: "off" } },
  ],
  webServer: {
    command: "node e2e/server.ts",
    url: `http://127.0.0.1:${PORT}/api/health`,
    env: { E2E_PORT: String(PORT) },
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    timeout: 30_000,
  },
});
