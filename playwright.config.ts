import { defineConfig } from "@playwright/test";

const executablePath = process.env.PLAYWRIGHT_CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined);

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3100",
    viewport: { width: 1440, height: 1000 },
    launchOptions: executablePath ? { executablePath } : undefined,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node -e \"import('express').then(({default:e})=>e().use(e.static('out')).listen(3100,'127.0.0.1'))\"",
    url: "http://127.0.0.1:3100",
    reuseExistingServer: false,
    timeout: 15000,
  },
});
