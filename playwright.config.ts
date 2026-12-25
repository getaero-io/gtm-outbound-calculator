import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:41392";

export default defineConfig({
  testDir: "./tests",
  use: { baseURL, locale: "en-US" },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 41392",
    url: baseURL,
    timeout: 120_000,
  },
});
