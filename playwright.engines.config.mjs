import { defineConfig } from "@playwright/test";
import config from "./playwright.config.mjs";

export default defineConfig({
  ...config,
  projects: ["firefox", "webkit"].map(browserName => ({
    name: browserName,
    use: { browserName, viewport: { width: 1280, height: 720 } }
  }))
});
