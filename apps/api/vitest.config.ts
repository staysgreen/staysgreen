import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: [
        // repositories.ts is data-access over drizzle: integration-tested
        // against real PostgreSQL in CI (needs the service container).
        "src/**/*.test.ts",
        "src/index.ts",
        "src/repositories.ts",
      ],
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 75,
        branches: 70,
      },
    },
  },
});
