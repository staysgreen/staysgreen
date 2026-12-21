import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Pure helper tests only; browser flows live in e2e/ (Playwright).
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
