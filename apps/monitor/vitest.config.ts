import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: [
        "src/**/*.test.ts",
        "src/index.ts",
        "src/scheduler.ts", // DB-driven loop: integration-tested in CI
        // SMTP transport needs a real server; config/message builders are
        // unit-tested, delivery is verified live (Ethereal) in deploy checks
        "src/notify-email.ts",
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
