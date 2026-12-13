import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:4183";

export default defineConfig({
  testDir: "./tools/browser",
  use: { baseURL, reducedMotion: "reduce" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } }
  ],
  webServer: {
    command: "python3 tools/serve.py 4183",
    stderr: "ignore",
    url: baseURL
  }
});
