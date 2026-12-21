import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: {
    jsx: { runtime: "automatic" },
  },
  test: {
    include: ["app/**/*.test.ts", "src/**/*.test.ts"],
    environment: "node",
  },
});
