import { describe, expect, it } from "vitest";
import {
  createMaintenanceWindowSchema,
  createMonitorSchema,
  httpAssertionsSchema,
  createNotificationChannelSchema,
  createStatusPageSchema,
  loginSchema,
  registerSchema,
  snoozeMonitorSchema,
  updateMaintenanceWindowSchema,
  updateMonitorSchema,
  updateNotificationChannelSchema,
  updateStatusPageSchema,
} from "./validation";

describe("registerSchema", () => {
  it("accepts valid input", () => {
    const parsed = registerSchema.parse({ email: "a@b.co", password: "longenough1" });
    expect(parsed.email).toBe("a@b.co");
  });

  it("rejects bad email and short password", () => {
    expect(registerSchema.safeParse({ email: "nope", password: "longenough1" }).success).toBe(false);
    expect(registerSchema.safeParse({ email: "a@b.co", password: "short" }).success).toBe(false);
  });
});

describe("status page theme schemas", () => {
  it("accepts every registered theme and mode on create/update", () => {
    for (const theme of ["classic", "minimal", "terminal", "cards", "warm"]) {
      expect(createStatusPageSchema.safeParse({ name: "Status", theme }).success).toBe(true);
      expect(updateStatusPageSchema.safeParse({ theme }).success).toBe(true);
    }
    for (const themeMode of ["system", "light", "dark"]) {
      expect(createStatusPageSchema.safeParse({ name: "Status", themeMode }).success).toBe(true);
      expect(updateStatusPageSchema.safeParse({ themeMode }).success).toBe(true);
    }
  });

  it("rejects unknown theme ids and modes", () => {
    expect(createStatusPageSchema.safeParse({ name: "Status", theme: "neon" }).success).toBe(false);
    expect(createStatusPageSchema.safeParse({ name: "Status", themeMode: "auto" }).success).toBe(false);
    expect(updateStatusPageSchema.safeParse({ theme: "neon" }).success).toBe(false);
    expect(updateStatusPageSchema.safeParse({ themeMode: "auto" }).success).toBe(false);
    expect(updateStatusPageSchema.safeParse({ theme: null }).success).toBe(false);
  });
});

describe("loginSchema", () => {
  it("accepts valid input", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x" }).success).toBe(true);
  });
});

describe("createMonitorSchema", () => {
  it("accepts a valid http monitor with defaults", () => {
    const parsed = createMonitorSchema.parse({ name: "site", type: "http", target: "https://example.com" });
    expect(parsed.intervalSeconds).toBe(60);
    expect(parsed.timeoutSeconds).toBe(30);
  });

  it("requires a port for tcp monitors", () => {
    const bad = createMonitorSchema.safeParse({ name: "x", type: "tcp", target: "db.internal" });
    expect(bad.success).toBe(false);
    const good = createMonitorSchema.safeParse({ name: "x", type: "tcp", target: "db.internal", port: 5432 });
    expect(good.success).toBe(true);
  });

  it("requires a valid URL for http monitors", () => {
    expect(createMonitorSchema.safeParse({ name: "x", type: "http", target: "not a url" }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ name: "x", type: "http", target: "ftp://example.com" }).success).toBe(false);
  });

  it("bounds interval and timeout", () => {
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", intervalSeconds: 5 }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", intervalSeconds: 10 }).success,
    ).toBe(true);
  });

  it("defaults failureThreshold to 1 and bounds it to 1..10", () => {
    const parsed = createMonitorSchema.parse({ name: "x", type: "http", target: "https://a.b" });
    expect(parsed.failureThreshold).toBe(1);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", failureThreshold: 5 }).success,
    ).toBe(true);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", failureThreshold: 10 }).success,
    ).toBe(true);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", failureThreshold: 0 }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", failureThreshold: 11 }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", failureThreshold: 2.5 }).success,
    ).toBe(false);
  });

  it("defaults response-time degradation fields (disabled, 3 consecutive)", () => {
    const parsed = createMonitorSchema.parse({ name: "x", type: "http", target: "https://a.b" });
    expect(parsed.responseTimeThresholdMs).toBeUndefined();
    expect(parsed.responseTimeThresholdConsecutive).toBe(3);
  });

  it("bounds responseTimeThresholdMs to 50..60000 and allows null (disabled)", () => {
    const base = { name: "x", type: "http", target: "https://a.b" };
    expect(createMonitorSchema.parse({ ...base, responseTimeThresholdMs: 50 }).responseTimeThresholdMs).toBe(50);
    expect(createMonitorSchema.parse({ ...base, responseTimeThresholdMs: 60000 }).responseTimeThresholdMs).toBe(60000);
    expect(createMonitorSchema.parse({ ...base, responseTimeThresholdMs: null }).responseTimeThresholdMs).toBeNull();
    for (const bad of [0, 49, 60001, -5, 100.5, "500"]) {
      expect(createMonitorSchema.safeParse({ ...base, responseTimeThresholdMs: bad }).success, String(bad)).toBe(false);
    }
  });

  it("bounds responseTimeThresholdConsecutive to 1..10", () => {
    const base = { name: "x", type: "http", target: "https://a.b" };
    expect(createMonitorSchema.parse({ ...base, responseTimeThresholdConsecutive: 1 }).responseTimeThresholdConsecutive).toBe(1);
    expect(createMonitorSchema.parse({ ...base, responseTimeThresholdConsecutive: 10 }).responseTimeThresholdConsecutive).toBe(10);
    for (const bad of [0, 11, -1, 2.5, "3"]) {
      expect(createMonitorSchema.safeParse({ ...base, responseTimeThresholdConsecutive: bad }).success, String(bad)).toBe(false);
    }
  });

  it("accepts response-time settings on any monitor type (checks without responseTimeMs ignore them)", () => {
    expect(
      createMonitorSchema.safeParse({
        name: "cron",
        type: "push",
        responseTimeThresholdMs: 500,
        responseTimeThresholdConsecutive: 2,
      }).success,
    ).toBe(true);
    expect(
      createMonitorSchema.safeParse({
        name: "db",
        type: "tcp",
        target: "db.internal",
        port: 5432,
        responseTimeThresholdMs: 200,
      }).success,
    ).toBe(true);
  });

  it("accepts an ssl monitor with a hostname and no port", () => {
    const parsed = createMonitorSchema.parse({
      name: "cert",
      type: "ssl",
      target: "example.com",
      expiryReminderDays: 30,
      ignoreTlsErrors: true,
    });
    expect(parsed.expiryReminderDays).toBe(30);
    expect(parsed.ignoreTlsErrors).toBe(true);
    expect(parsed.intervalSeconds).toBe(60);
  });

  it("accepts an ssl monitor with a custom port", () => {
    expect(createMonitorSchema.safeParse({ name: "x", type: "ssl", target: "example.com", port: 8443 }).success).toBe(
      true,
    );
  });

  it("rejects ssl monitors with URL-like or malformed targets", () => {
    expect(createMonitorSchema.safeParse({ name: "x", type: "ssl", target: "https://example.com" }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ name: "x", type: "ssl", target: "example.com/path" }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ name: "x", type: "ssl", target: "example.com:443" }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ name: "x", type: "ssl", target: "-bad-.example.com" }).success).toBe(false);
  });

  it("bounds expiryReminderDays for ssl monitors", () => {
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "ssl", target: "example.com", expiryReminderDays: 0 }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "ssl", target: "example.com", expiryReminderDays: 366 }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "ssl", target: "example.com", expiryReminderDays: 365 }).success,
    ).toBe(true);
  });

  it("accepts keyword fields on http monitors", () => {
    const parsed = createMonitorSchema.parse({
      name: "x",
      type: "http",
      target: "https://a.b",
      keyword: "200 OK",
      invertKeyword: true,
    });
    expect(parsed.keyword).toBe("200 OK");
    expect(parsed.invertKeyword).toBe(true);
  });

  it("rejects keyword fields on tcp/ping monitors", () => {
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "tcp", target: "db.internal", port: 5432, keyword: "x" })
        .success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "tcp", target: "db.internal", port: 5432, invertKeyword: true })
        .success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "ping", target: "example.com", keyword: "x" }).success,
    ).toBe(false);
  });

  it("rejects an empty keyword string", () => {
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", keyword: "" }).success,
    ).toBe(false);
  });

  it("accepts a dns monitor with record type and optional expected value", () => {
    const parsed = createMonitorSchema.parse({ name: "x", type: "dns", target: "example.com", dnsRecordType: "A" });
    expect(parsed.dnsRecordType).toBe("A");
    expect(parsed.dnsExpectedValue).toBeNull();

    const withValue = createMonitorSchema.parse({
      name: "x",
      type: "dns",
      target: "example.com",
      dnsRecordType: "TXT",
      dnsExpectedValue: "v=spf1 -all",
    });
    expect(withValue.dnsExpectedValue).toBe("v=spf1 -all");
  });

  it("rejects a dns monitor without a record type or with a URL target", () => {
    expect(createMonitorSchema.safeParse({ name: "x", type: "dns", target: "example.com" }).success).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "dns", target: "https://example.com", dnsRecordType: "A" })
        .success,
    ).toBe(false);
  });

  it("rejects unknown dns record types and dns fields on other monitor types", () => {
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "dns", target: "example.com", dnsRecordType: "SRV" }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "x",
        type: "http",
        target: "https://a.b",
        dnsRecordType: "A",
        dnsExpectedValue: "1.2.3.4",
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "tcp", target: "db.internal", port: 53, dnsRecordType: "A" })
        .success,
    ).toBe(false);
  });
});

describe("createMonitorSchema — push (heartbeat) monitors", () => {
  it("accepts a push monitor without target or port", () => {
    const parsed = createMonitorSchema.parse({ name: "nightly cron", type: "push" });
    expect(parsed.type).toBe("push");
    expect(parsed.target).toBeUndefined();
    expect(parsed.intervalSeconds).toBe(60);
    expect(parsed.failureThreshold).toBe(1);
  });

  it("accepts an explicit grace period and bounds it", () => {
    expect(createMonitorSchema.safeParse({ name: "x", type: "push", graceSeconds: 300 }).success).toBe(true);
    expect(createMonitorSchema.safeParse({ name: "x", type: "push", graceSeconds: 0 }).success).toBe(true);
    expect(createMonitorSchema.safeParse({ name: "x", type: "push", graceSeconds: 86400 }).success).toBe(true);
    expect(createMonitorSchema.safeParse({ name: "x", type: "push", graceSeconds: -1 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ name: "x", type: "push", graceSeconds: 86401 }).success).toBe(false);
  });

  it("rejects graceSeconds on non-push monitors", () => {
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", graceSeconds: 60 }).success,
    ).toBe(false);
    expect(createMonitorSchema.safeParse({ name: "x", type: "tcp", target: "db", port: 1, graceSeconds: 1 }).success).toBe(
      false,
    );
  });

  it("still requires a target for the active types", () => {
    expect(createMonitorSchema.safeParse({ name: "x", type: "http" }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ name: "x", type: "tcp", port: 5432 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ name: "x", type: "ping" }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ name: "x", type: "ssl" }).success).toBe(false);
  });

  it("rejects keyword fields on push monitors", () => {
    expect(createMonitorSchema.safeParse({ name: "x", type: "push", keyword: "x" }).success).toBe(false);
  });

  it("validates graceSeconds on update as well", () => {
    expect(updateMonitorSchema.safeParse({ graceSeconds: 120 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ graceSeconds: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ graceSeconds: -5 }).success).toBe(false);
  });

  it("accepts optional cron schedule + timezone + maxRunSeconds for push monitors", () => {
    const parsed = createMonitorSchema.parse({
      name: "nightly",
      type: "push",
      cronExpression: "0 2 * * *",
      cronTimezone: "Europe/Berlin",
      maxRunSeconds: 600,
      graceSeconds: 300,
    });
    expect(parsed.cronExpression).toBe("0 2 * * *");
    expect(parsed.cronTimezone).toBe("Europe/Berlin");
    expect(parsed.maxRunSeconds).toBe(600);
    expect(parsed.graceSeconds).toBe(300);

    const defaults = createMonitorSchema.parse({ name: "simple", type: "push" });
    expect(defaults.cronExpression).toBeNull();
    expect(defaults.cronTimezone).toBeNull();
    expect(defaults.maxRunSeconds).toBeUndefined();
  });

  it("rejects invalid cron expressions with a helpful reason", () => {
    const wrongFields = createMonitorSchema.safeParse({
      name: "x",
      type: "push",
      cronExpression: "0 0 2 * * *",
    });
    expect(wrongFields.success).toBe(false);
    if (!wrongFields.success) {
      expect(JSON.stringify(wrongFields.error.flatten())).toContain("5 fields");
    }

    const outOfRange = createMonitorSchema.safeParse({
      name: "x",
      type: "push",
      cronExpression: "61 * * * *",
    });
    expect(outOfRange.success).toBe(false);
    if (!outOfRange.success) {
      expect(JSON.stringify(outOfRange.error.flatten())).toContain("Invalid cron expression");
    }
  });

  it("validates IANA timezones and requires a cron expression when a timezone is given", () => {
    expect(
      createMonitorSchema.safeParse({
        name: "x",
        type: "push",
        cronExpression: "0 2 * * *",
        cronTimezone: "Not/AZone",
      }).success,
    ).toBe(false);

    const withoutCron = createMonitorSchema.safeParse({
      name: "x",
      type: "push",
      cronTimezone: "UTC",
    });
    expect(withoutCron.success).toBe(false);
    if (!withoutCron.success) {
      expect(JSON.stringify(withoutCron.error.flatten())).toContain("cronTimezone requires cronExpression");
    }
  });

  it("rejects schedule and maxRun fields on non-push monitors", () => {
    for (const extra of [
      { cronExpression: "0 2 * * *" },
      { cronTimezone: "UTC" },
      { maxRunSeconds: 300 },
    ]) {
      expect(
        createMonitorSchema.safeParse({
          name: "x",
          type: "http",
          target: "https://a.b",
          ...extra,
        }).success,
      ).toBe(false);
    }
  });

  it("validates schedule fields on update as well", () => {
    expect(updateMonitorSchema.safeParse({ cronExpression: "*/5 * * * *" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ cronExpression: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ cronTimezone: "America/New_York" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ maxRunSeconds: 120 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ maxRunSeconds: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ maxRunSeconds: 0 }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ maxRunSeconds: 86401 }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ cronExpression: "bad" }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ cronExpression: null, cronTimezone: "UTC" }).success).toBe(false);
  });
});

describe("httpAssertionsSchema", () => {
  it("accepts each assertion type and applies defaults", () => {
    const parsed = httpAssertionsSchema.parse([
      { type: "json_path", path: "$.data.items[0].status", operator: "equals", value: "ok" },
      { type: "json_path", path: "$.count", operator: "not_equals", value: 0 },
      { type: "json_path", path: "$.flag", operator: "contains", value: true },
      { type: "json_path", path: "$.name", operator: "exists" },
      { type: "json_path", path: "$.missing", operator: "not_exists" },
      { type: "header", name: "Content-Type", operator: "contains", value: "json" },
      { type: "header", name: "x-version", operator: "equals", value: "2" },
      { type: "header", name: "Server", operator: "exists" },
      { type: "header", name: "X-Debug", operator: "not_exists" },
      { type: "body_regex", pattern: "ok\\d+", ignoreCase: true },
    ]);
    expect(parsed).toHaveLength(10);
    expect(parsed[0]).toEqual({
      type: "json_path",
      path: "$.data.items[0].status",
      operator: "equals",
      value: "ok",
    });
    expect(parsed[9]).toEqual({ type: "body_regex", pattern: "ok\\d+", ignoreCase: true });

    const defaultRegex = httpAssertionsSchema.parse([{ type: "body_regex", pattern: "ok" }]);
    expect(defaultRegex[0]).toEqual({ type: "body_regex", pattern: "ok", ignoreCase: false });

    const size = httpAssertionsSchema.parse([
      { type: "body_size", minBytes: 10, maxBytes: 100 },
      { type: "body_size", minBytes: 0 },
      { type: "body_size", maxBytes: 100_000 },
    ]);
    expect(size).toEqual([
      { type: "body_size", minBytes: 10, maxBytes: 100 },
      { type: "body_size", minBytes: 0 },
      { type: "body_size", maxBytes: 100_000 },
    ]);
  });

  it("rejects more than 10 assertions", () => {
    const many = Array.from({ length: 11 }, () => ({ type: "header", name: "X-Ok", operator: "exists" }));
    const result = httpAssertionsSchema.safeParse(many);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(JSON.stringify(result.error.issues)).toContain("too many assertions (max 10)");
    }
  });

  it("rejects an overly large serialized assertions payload", () => {
    const key = "a".repeat(250);
    const value = "x".repeat(512);
    const ten = Array.from({ length: 10 }, () => ({
      type: "json_path",
      path: `$.${key}`,
      operator: "equals",
      value,
    }));
    const result = httpAssertionsSchema.safeParse(ten);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(JSON.stringify(result.error.issues)).toContain("too large");
    }
  });

  it("rejects unknown assertion types and missing fields", () => {
    expect(httpAssertionsSchema.safeParse([{ type: "nope" }]).success).toBe(false);
    expect(httpAssertionsSchema.safeParse([{ type: "header", operator: "exists" }]).success).toBe(false);
    expect(httpAssertionsSchema.safeParse([{ type: "body_regex" }]).success).toBe(false);
    expect(httpAssertionsSchema.safeParse([{ type: "body_size" }]).success).toBe(false);
  });

  it("validates json_path paths and value rules", () => {
    const badPaths = ["", "a.b", "$.", "$..a", "$[", "$['a]", "$.a b", `$.${"a".repeat(260)}`, `$${".a".repeat(17)}`];
    for (const path of badPaths) {
      const result = httpAssertionsSchema.safeParse([
        { type: "json_path", path, operator: "exists" },
      ]);
      expect(result.success, path).toBe(false);
    }
    expect(
      httpAssertionsSchema.safeParse([
        { type: "json_path", path: "['a']", operator: "exists" },
      ]).success,
    ).toBe(false);
    const missingValue = httpAssertionsSchema.safeParse([
      { type: "json_path", path: "$.a", operator: "equals" },
    ]);
    expect(missingValue.success).toBe(false);
    if (!missingValue.success) {
      expect(missingValue.error.issues.map((i) => i.message).join(" ")).toContain(
        'value is required for the "equals" operator',
      );
    }
    const extraValue = httpAssertionsSchema.safeParse([
      { type: "json_path", path: "$.a", operator: "exists", value: "x" },
    ]);
    expect(extraValue.success).toBe(false);
    if (!extraValue.success) {
      expect(extraValue.error.issues.map((i) => i.message).join(" ")).toContain(
        'value is not allowed for the "exists" operator',
      );
    }
    expect(
      httpAssertionsSchema.safeParse([
        { type: "json_path", path: "$.a", operator: "equals", value: "x".repeat(513) },
      ]).success,
    ).toBe(false);
    expect(
      httpAssertionsSchema.safeParse([
        { type: "json_path", path: "$.a", operator: "equals", value: Number.POSITIVE_INFINITY },
      ]).success,
    ).toBe(false);
    expect(
      httpAssertionsSchema.safeParse([
        { type: "json_path", path: "$.a", operator: "contains", value: 3 },
      ]).success,
    ).toBe(true);
  });

  it("validates header names, values and operators", () => {
    expect(
      httpAssertionsSchema.safeParse([{ type: "header", name: "bad header", operator: "exists" }]).success,
    ).toBe(false);
    expect(
      httpAssertionsSchema.safeParse([{ type: "header", name: "x".repeat(65), operator: "exists" }]).success,
    ).toBe(false);
    expect(
      httpAssertionsSchema.safeParse([{ type: "header", name: "X", operator: "equals" }]).success,
    ).toBe(false);
    expect(
      httpAssertionsSchema.safeParse([{ type: "header", name: "X", operator: "contains" }]).success,
    ).toBe(false);
    expect(
      httpAssertionsSchema.safeParse([{ type: "header", name: "X", operator: "not_exists", value: "v" }]).success,
    ).toBe(false);
    expect(
      httpAssertionsSchema.safeParse([
        { type: "header", name: "X", operator: "equals", value: "v".repeat(513) },
      ]).success,
    ).toBe(false);
    expect(
      httpAssertionsSchema.safeParse([{ type: "header", name: "X", operator: "equals", value: "" }]).success,
    ).toBe(true);
  });

  it("validates regex syntax/safety and length", () => {
    for (const pattern of ["(", "[a-", "a".repeat(513), "(a+)+", "(a|b)+", "(a)\\1", "(?=a)b", "a{1001}"]) {
      const result = httpAssertionsSchema.safeParse([{ type: "body_regex", pattern }]);
      expect(result.success, pattern).toBe(false);
    }
    expect(
      httpAssertionsSchema.safeParse([{ type: "body_regex", pattern: "^ok\\s+\\d+$", ignoreCase: true }]).success,
    ).toBe(true);
  });

  it("validates body_size bounds", () => {
    for (const assertion of [
      { type: "body_size", minBytes: -1 },
      { type: "body_size", maxBytes: -1 },
      { type: "body_size", minBytes: 1.5 },
      { type: "body_size", maxBytes: "10" },
      { type: "body_size", minBytes: 0, maxBytes: 1_000_000_001 },
      { type: "body_size", minBytes: 100, maxBytes: 10 },
    ]) {
      expect(httpAssertionsSchema.safeParse([assertion]).success, JSON.stringify(assertion)).toBe(false);
    }
    expect(httpAssertionsSchema.safeParse([{ type: "body_size", minBytes: 0, maxBytes: 0 }]).success).toBe(true);
  });
});

describe("updateMonitorSchema", () => {
  it("rejects empty patches", () => {
    expect(updateMonitorSchema.safeParse({}).success).toBe(false);
  });

  it("accepts partial patches", () => {
    expect(updateMonitorSchema.safeParse({ name: "renamed" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ status: "paused" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ failureThreshold: 3 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ expiryReminderDays: 14 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ expiryReminderDays: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ ignoreTlsErrors: true }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ expiryReminderDays: 400 }).success).toBe(false);
  });

  it("bounds failureThreshold to 1..10", () => {
    expect(updateMonitorSchema.safeParse({ failureThreshold: 0 }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ failureThreshold: 11 }).success).toBe(false);
  });

  it("accepts and bounds response-time degradation patches", () => {
    expect(updateMonitorSchema.safeParse({ responseTimeThresholdMs: 1500 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ responseTimeThresholdMs: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ responseTimeThresholdMs: 49 }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ responseTimeThresholdMs: 60001 }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ responseTimeThresholdConsecutive: 1 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ responseTimeThresholdConsecutive: 10 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ responseTimeThresholdConsecutive: 0 }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ responseTimeThresholdConsecutive: 11 }).success).toBe(false);
  });

  it("accepts degraded in status patches", () => {
    expect(updateMonitorSchema.safeParse({ status: "degraded" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ status: "bogus" }).success).toBe(false);
  });

  it("accepts keyword field patches (nullable)", () => {
    expect(updateMonitorSchema.safeParse({ keyword: "ok" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ keyword: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ invertKeyword: true }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ keyword: "" }).success).toBe(false);
  });

  it("accepts dns field patches (nullable)", () => {
    expect(updateMonitorSchema.safeParse({ dnsRecordType: "MX" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ dnsRecordType: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ dnsExpectedValue: "10 mail.example.com" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ dnsExpectedValue: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ dnsRecordType: "SRV" }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ dnsExpectedValue: "" }).success).toBe(false);
  });

  it("accepts http field patches (nullable)", () => {
    expect(updateMonitorSchema.safeParse({ httpMethod: "POST" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ httpMethod: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ httpMethod: "TRACE" }).success).toBe(false);
    expect(
      updateMonitorSchema.safeParse({ httpHeaders: { "X-Api-Key": "secret" } }).success,
    ).toBe(true);
    expect(updateMonitorSchema.safeParse({ httpHeaders: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ httpBody: '{"a":1}' }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ httpBody: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ httpExpectedStatus: "200-299,4xx" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ httpExpectedStatus: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ httpExpectedStatus: "2xx-3xx" }).success).toBe(false);
  });

  it("rejects a body combined with GET/HEAD in the same patch", () => {
    expect(updateMonitorSchema.safeParse({ httpMethod: "HEAD", httpBody: "x" }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ httpMethod: "GET", httpBody: "x" }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ httpMethod: "POST", httpBody: "x" }).success).toBe(true);
  });
});

describe("createMonitorSchema — advanced http options", () => {
  const base = { name: "x", type: "http", target: "https://a.b" };

  it("defaults all four fields to null", () => {
    const parsed = createMonitorSchema.parse(base);
    expect(parsed.httpMethod).toBeNull();
    expect(parsed.httpHeaders).toBeNull();
    expect(parsed.httpBody).toBeNull();
    expect(parsed.httpExpectedStatus).toBeNull();
  });

  it("accepts a fully populated http monitor", () => {
    const parsed = createMonitorSchema.parse({
      ...base,
      httpMethod: "POST",
      httpHeaders: { "X-Api-Key": "secret", "content-type": "application/json" },
      httpBody: '{"user":"demo"}',
      httpExpectedStatus: "200-299,4xx",
    });
    expect(parsed.httpMethod).toBe("POST");
    expect(parsed.httpHeaders).toEqual({ "X-Api-Key": "secret", "content-type": "application/json" });
    expect(parsed.httpBody).toBe('{"user":"demo"}');
    expect(parsed.httpExpectedStatus).toBe("200-299,4xx");
  });

  it("accepts every documented method and rejects unknown ones", () => {
    for (const method of ["GET", "POST", "PUT", "PATCH", "HEAD", "OPTIONS", "DELETE"]) {
      expect(createMonitorSchema.safeParse({ ...base, httpMethod: method }).success).toBe(true);
    }
    expect(createMonitorSchema.safeParse({ ...base, httpMethod: "TRACE" }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, httpMethod: "get" }).success).toBe(false);
  });

  it("rejects http fields on other monitor types", () => {
    const result = createMonitorSchema.safeParse({
      name: "x",
      type: "tcp",
      target: "db.internal",
      port: 5432,
      httpMethod: "POST",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]!.message).toBe("http fields are only valid for http monitors");
      expect(result.error.issues[0]!.path).toEqual(["httpMethod"]);
    }
    expect(
      createMonitorSchema.safeParse({ ...base, type: "dns", target: "example.com", dnsRecordType: "A", httpHeaders: {} })
        .success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ ...base, type: "ping", target: "example.com", httpExpectedStatus: "2xx" })
        .success,
    ).toBe(false);
  });

  it("rejects a body on GET and HEAD requests", () => {
    for (const method of ["GET", "HEAD"]) {
      const result = createMonitorSchema.safeParse({ ...base, httpMethod: method, httpBody: "nope" });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]!.message).toBe("a request body is not allowed for GET/HEAD requests");
      }
    }
    expect(createMonitorSchema.safeParse({ ...base, httpMethod: "POST", httpBody: "ok" }).success).toBe(true);
  });

  it("validates the expected-status grammar", () => {
    for (const spec of ["2xx", "200", "200-299,4xx", "204,301", "5XX"]) {
      expect(createMonitorSchema.safeParse({ ...base, httpExpectedStatus: spec }).success).toBe(true);
    }
    for (const spec of ["2xx-3xx", "999", "6xx", "300-299", "abc", "", "200,"]) {
      expect(createMonitorSchema.safeParse({ ...base, httpExpectedStatus: spec }).success).toBe(false);
    }
  });

  it("bounds headers (count, name, value)", () => {
    expect(createMonitorSchema.safeParse({ ...base, httpHeaders: { "a b": "x" } }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, httpHeaders: { "x:y": "v" } }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, httpHeaders: { "": "v" } }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, httpHeaders: { ok: "v".repeat(513) } }).success).toBe(false);
    expect(
      createMonitorSchema.safeParse({ ...base, httpHeaders: { ["x".repeat(65)]: "v" } }).success,
    ).toBe(false);
    const sixteen = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`h${i}`, "v"]));
    expect(createMonitorSchema.safeParse({ ...base, httpHeaders: sixteen }).success).toBe(false);
    const fifteen = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`h${i}`, "v"]));
    expect(createMonitorSchema.safeParse({ ...base, httpHeaders: fifteen }).success).toBe(true);
  });

  it("bounds the body length", () => {
    expect(createMonitorSchema.safeParse({ ...base, httpMethod: "POST", httpBody: "x".repeat(8193) }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, httpMethod: "POST", httpBody: "x".repeat(8192) }).success).toBe(true);
  });

  it("defaults httpAssertions to null and accepts structured assertions", () => {
    expect(createMonitorSchema.parse(base).httpAssertions).toBeNull();
    const parsed = createMonitorSchema.parse({
      ...base,
      httpAssertions: [
        { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
        { type: "body_regex", pattern: "\\bok\\b" },
      ],
    });
    expect(parsed.httpAssertions).toEqual([
      { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
      { type: "body_regex", pattern: "\\bok\\b", ignoreCase: false },
    ]);
  });

  it("rejects assertions on non-http monitors", () => {
    const result = createMonitorSchema.safeParse({
      name: "x",
      type: "tcp",
      target: "db.internal",
      port: 5432,
      httpAssertions: [{ type: "header", name: "X", operator: "exists" }],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(JSON.stringify(result.error.issues)).toContain("http fields are only valid for http monitors");
    }
  });

  it("validates assertions on update and allows clearing with null", () => {
    expect(updateMonitorSchema.safeParse({ httpAssertions: null }).success).toBe(true);
    expect(
      updateMonitorSchema.safeParse({
        httpAssertions: [{ type: "body_size", minBytes: 1, maxBytes: 2 }],
      }).success,
    ).toBe(true);
    expect(
      updateMonitorSchema.safeParse({
        httpAssertions: [{ type: "json_path", path: "bad", operator: "exists" }],
      }).success,
    ).toBe(false);
  });
});

describe("monitor notification fields", () => {
  const base = { name: "x", type: "http", target: "https://a.b" };

  it("accepts a valid Slack webhook URL and numeric chat id", () => {
    const parsed = createMonitorSchema.parse({
      ...base,
      slackWebhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX",
      telegramChatId: "-1001234567890",
    });
    expect(parsed.slackWebhookUrl).toBe("https://hooks.slack.com/services/T000/B000/XXXX");
    expect(parsed.telegramChatId).toBe("-1001234567890");
  });

  it("accepts a positive chat id and null values", () => {
    const parsed = createMonitorSchema.parse({
      ...base,
      slackWebhookUrl: null,
      telegramChatId: "12345",
    });
    expect(parsed.telegramChatId).toBe("12345");
    expect(parsed.slackWebhookUrl).toBeNull();
  });

  it("rejects a Slack field that is not a hooks.slack.com URL", () => {
    expect(
      createMonitorSchema.safeParse({ ...base, slackWebhookUrl: "https://hooks.example.com/x" }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ ...base, slackWebhookUrl: "http://hooks.slack.com/services/T/B/X" }).success,
    ).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, slackWebhookUrl: "not a url" }).success).toBe(false);
    expect(
      createMonitorSchema.safeParse({ ...base, slackWebhookUrl: "https://hooks.slack.com/" }).success,
    ).toBe(false);
  });

  it("rejects non-numeric chat ids", () => {
    expect(createMonitorSchema.safeParse({ ...base, telegramChatId: "@channel" }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, telegramChatId: "12abc" }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, telegramChatId: "--1" }).success).toBe(false);
  });

  it("validates the fields on update as well", () => {
    expect(updateMonitorSchema.safeParse({ slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" }).success).toBe(
      true,
    );
    expect(updateMonitorSchema.safeParse({ slackWebhookUrl: "https://evil.example/x" }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ telegramChatId: "abc" }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ slackWebhookUrl: null, telegramChatId: null }).success).toBe(true);
  });
});

describe("createMaintenanceWindowSchema", () => {
  const valid = {
    name: "Planned work",
    startsAt: "2026-06-01T02:00:00Z",
    endsAt: "2026-06-01T03:00:00Z",
  };

  it("accepts a one-shot window and coerces to UTC Dates", () => {
    const parsed = createMaintenanceWindowSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.startsAt).toEqual(new Date("2026-06-01T02:00:00Z"));
      expect(parsed.data.recurrence).toBe("none");
      expect(parsed.data.monitorIds ?? null).toBeNull();
    }
  });

  it("rejects endsAt before startsAt", () => {
    expect(
      createMaintenanceWindowSchema.safeParse({ ...valid, endsAt: "2026-06-01T02:00:00Z" }).success,
    ).toBe(false);
  });

  it("rejects unparseable dates", () => {
    expect(createMaintenanceWindowSchema.safeParse({ ...valid, startsAt: "sometime" }).success).toBe(false);
  });

  it("accepts weekly windows shorter than 7 days", () => {
    const parsed = createMaintenanceWindowSchema.safeParse({
      ...valid,
      recurrence: "weekly",
      endsAt: "2026-06-07T03:00:00Z",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects weekly windows of 7 days or more", () => {
    expect(
      createMaintenanceWindowSchema.safeParse({
        ...valid,
        recurrence: "weekly",
        endsAt: "2026-06-08T03:00:00Z",
      }).success,
    ).toBe(false);
  });

  it("rejects unknown recurrence values", () => {
    expect(createMaintenanceWindowSchema.safeParse({ ...valid, recurrence: "daily" }).success).toBe(false);
  });
});

describe("updateMaintenanceWindowSchema", () => {
  it("rejects empty patches", () => {
    expect(updateMaintenanceWindowSchema.safeParse({}).success).toBe(false);
  });

  it("accepts partial patches", () => {
    expect(updateMaintenanceWindowSchema.safeParse({ name: "renamed" }).success).toBe(true);
    expect(updateMaintenanceWindowSchema.safeParse({ monitorIds: null }).success).toBe(true);
  });

  it("rejects invalid monitor ids", () => {
    expect(updateMaintenanceWindowSchema.safeParse({ monitorIds: ["nope"] }).success).toBe(false);
  });
});

describe("createNotificationChannelSchema", () => {
  const slack = { name: "Ops Slack", type: "slack", slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" };
  const telegram = { name: "TG", type: "telegram", telegramChatId: "-1001234567890" };
  const email = { name: "On-call", type: "email", emailTo: "ops@example.com" };

  it("accepts one valid channel per type", () => {
    expect(createNotificationChannelSchema.safeParse(slack).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse(telegram).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse(email).success).toBe(true);
  });

  it("requires a non-empty name", () => {
    expect(createNotificationChannelSchema.safeParse({ ...email, name: "" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...email, name: undefined }).success).toBe(false);
  });

  it("rejects the wrong or missing per-type config", () => {
    expect(createNotificationChannelSchema.safeParse({ name: "S", type: "slack" }).success).toBe(false);
    expect(
      createNotificationChannelSchema.safeParse({ name: "S", type: "slack", slackWebhookUrl: "https://example.com" })
        .success,
    ).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ name: "T", type: "telegram", telegramChatId: "abc" }).success).toBe(
      false,
    );
    expect(createNotificationChannelSchema.safeParse({ name: "E", type: "email", emailTo: "not-an-email" }).success).toBe(
      false,
    );
  });

  it("rejects config fields belonging to other types", () => {
    expect(
      createNotificationChannelSchema.safeParse({ ...telegram, emailTo: "ops@example.com" }).success,
    ).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...slack, telegramChatId: "123" }).success).toBe(false);
  });

  it("rejects unknown types", () => {
    expect(createNotificationChannelSchema.safeParse({ name: "X", type: "nonsense" }).success).toBe(false);
  });
});

describe("createNotificationChannelSchema — webhook and discord types", () => {
  const webhook = { name: "Ops hook", type: "webhook", webhookUrl: "https://hooks.example.com/monitor" };
  const discord = {
    name: "Discord ops",
    type: "discord",
    discordWebhookUrl: "https://discord.com/api/webhooks/12345/abcdef",
  };

  it("accepts one valid channel per new type", () => {
    expect(createNotificationChannelSchema.safeParse(webhook).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse(discord).success).toBe(true);
    // notify_on defaults to 'all'
    const parsed = createNotificationChannelSchema.parse(webhook);
    expect(parsed.notifyOn).toBe("all");
  });

  it("accepts every notify_on value", () => {
    for (const notifyOn of ["all", "down_only", "recovery_only"]) {
      expect(createNotificationChannelSchema.safeParse({ ...webhook, notifyOn }).success).toBe(true);
    }
  });

  it("rejects invalid notify_on values", () => {
    expect(createNotificationChannelSchema.safeParse({ ...webhook, notifyOn: "sometimes" }).success).toBe(false);
  });

  it("requires an https webhookUrl and rejects wrong/missing config", () => {
    expect(createNotificationChannelSchema.safeParse({ name: "W", type: "webhook" }).success).toBe(false);
    expect(
      createNotificationChannelSchema.safeParse({ name: "W", type: "webhook", webhookUrl: "http://hooks.example.com/x" })
        .success,
    ).toBe(false);
  });

  it("accepts an optional webhook secret and caps it at 256 chars", () => {
    expect(createNotificationChannelSchema.safeParse({ ...webhook, webhookSecret: "s3cret" }).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse({ ...webhook, webhookSecret: "x".repeat(257) }).success).toBe(false);
  });

  it("rejects a webhook secret without a webhookUrl (secret is only meaningful for the url)", () => {
    expect(createNotificationChannelSchema.safeParse({ name: "W", type: "webhook", webhookSecret: "s3cret" }).success)
      .toBe(false);
  });

  it("requires the Discord webhook URL format", () => {
    expect(
      createNotificationChannelSchema.safeParse({ name: "D", type: "discord", discordWebhookUrl: "https://hooks.slack.com/x" })
        .success,
    ).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ name: "D", type: "discord" }).success).toBe(false);
    expect(
      createNotificationChannelSchema.safeParse({
        name: "D",
        type: "discord",
        discordWebhookUrl: "https://discord.com/api/webhooks/123/abc",
      }).success,
    ).toBe(true);
  });

  it("rejects config fields of other types on the new types too", () => {
    expect(createNotificationChannelSchema.safeParse({ ...webhook, slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" })
      .success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...discord, webhookUrl: "https://hooks.example.com/x" }).success)
      .toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...discord, emailTo: "ops@example.com" }).success).toBe(false);
  });
});

describe("updateNotificationChannelSchema", () => {
  it("rejects empty patches", () => {
    expect(updateNotificationChannelSchema.safeParse({}).success).toBe(false);
  });

  it("accepts partial patches", () => {
    expect(updateNotificationChannelSchema.safeParse({ name: "renamed" }).success).toBe(true);
    expect(updateNotificationChannelSchema.safeParse({ emailTo: "a@b.co" }).success).toBe(true);
  });

  it("accepts the new config fields and notify_on", () => {
    expect(updateNotificationChannelSchema.safeParse({ webhookUrl: "https://hooks.example.com/x" }).success).toBe(true);
    expect(updateNotificationChannelSchema.safeParse({ webhookSecret: "s3cret" }).success).toBe(true);
    expect(updateNotificationChannelSchema.safeParse({ discordWebhookUrl: "https://discord.com/api/webhooks/1/x" }).success)
      .toBe(true);
    expect(updateNotificationChannelSchema.safeParse({ notifyOn: "down_only" }).success).toBe(true);
    expect(updateNotificationChannelSchema.safeParse({ notifyOn: "sometimes" }).success).toBe(false);
    expect(updateNotificationChannelSchema.safeParse({ webhookSecret: "x".repeat(257) }).success).toBe(false);
  });

  it("accepts the ntfy, Gotify, Teams and PagerDuty fields with strict validation", () => {
    expect(
      updateNotificationChannelSchema.safeParse({
        ntfyServerUrl: "https://ntfy.sh",
        ntfyTopic: "ops_alerts",
        ntfyToken: "tk_abc",
        ntfyPriority: 5,
        ntfyTags: "warning,rotating_light",
      }).success,
    ).toBe(true);
    expect(updateNotificationChannelSchema.safeParse({ ntfyPriority: 6 }).success).toBe(false);
    expect(
      updateNotificationChannelSchema.safeParse({
        gotifyServerUrl: "http://gotify.local:8080",
        gotifyAppToken: "A.secret",
        gotifyPriority: 10,
      }).success,
    ).toBe(true);
    expect(updateNotificationChannelSchema.safeParse({ gotifyPriority: 11 }).success).toBe(false);
    expect(updateNotificationChannelSchema.safeParse({ gotifyPriority: -1 }).success).toBe(false);
    expect(
      updateNotificationChannelSchema.safeParse({
        teamsWebhookUrl: "https://contoso.webhook.office.com/webhookb2/abc",
      }).success,
    ).toBe(true);
    expect(updateNotificationChannelSchema.safeParse({ teamsWebhookUrl: "http://contoso.webhook.office.com/x" }).success)
      .toBe(false);
    expect(
      updateNotificationChannelSchema.safeParse({
        pagerdutyRoutingKey: "0123456789abcdef0123456789abcdef",
      }).success,
    ).toBe(true);
    expect(updateNotificationChannelSchema.safeParse({ pagerdutyRoutingKey: "short" }).success).toBe(false);
  });
});

describe("createNotificationChannelSchema — ntfy, Gotify, Teams and PagerDuty", () => {
  const slack = { name: "Ops Slack", type: "slack", slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" };
  const webhook = { name: "Ops hook", type: "webhook", webhookUrl: "https://hooks.example.com/monitor" };
  const ntfy = {
    name: "Ops ntfy",
    type: "ntfy",
    ntfyServerUrl: "https://ntfy.sh",
    ntfyTopic: "staysgreen_alerts",
  };
  const gotify = {
    name: "Ops Gotify",
    type: "gotify",
    gotifyServerUrl: "https://gotify.example.com",
    gotifyAppToken: "A.secretToken",
  };
  const teams = {
    name: "Ops Teams",
    type: "teams",
    teamsWebhookUrl: "https://contoso.webhook.office.com/webhookb2/123/IncomingWebhook/abc",
  };
  const pagerduty = {
    name: "Ops PagerDuty",
    type: "pagerduty",
    pagerdutyRoutingKey: "0123456789abcdef0123456789abcdef",
  };

  it("accepts valid configs for every new type", () => {
    expect(createNotificationChannelSchema.safeParse(ntfy).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse(gotify).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse(teams).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse(pagerduty).success).toBe(true);
    expect(
      createNotificationChannelSchema.safeParse({
        ...ntfy,
        ntfyToken: "tk_secret",
        ntfyPriority: 4,
        ntfyTags: "warning,skull",
      }).success,
    ).toBe(true);
    expect(
      createNotificationChannelSchema.safeParse({ ...gotify, gotifyPriority: 7 }).success,
    ).toBe(true);
  });

  it("requires the per-type required fields", () => {
    expect(createNotificationChannelSchema.safeParse({ name: "N", type: "ntfy" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyTopic: undefined }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ name: "G", type: "gotify" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, gotifyAppToken: undefined }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ name: "T", type: "teams" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ name: "P", type: "pagerduty" }).success).toBe(false);
  });

  it("validates ntfy server URL, topic, token, priority and tags", () => {
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyServerUrl: "ftp://ntfy.sh" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyServerUrl: "https://u:p@ntfy.sh" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyServerUrl: "https://ntfy.sh/?x=1" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyServerUrl: "not a url" }).success).toBe(false);
    // http is allowed for self-hosted ntfy
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyServerUrl: "http://ntfy.local:8080" }).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyTopic: "has space" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyTopic: "a".repeat(65) }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyTopic: "bad/topic" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyTopic: "ok-topic_1" }).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyToken: "bad token" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyToken: "x".repeat(513) }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyPriority: 0 }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyPriority: 6 }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyPriority: 1 }).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyTags: "warning,rotating_light" }).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyTags: "bad tag" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyTags: "a,b,c,d,e,f,g,h,i,j,k" }).success).toBe(false);
  });

  it("validates Gotify server URL, app token and priority", () => {
    expect(createNotificationChannelSchema.safeParse({ ...gotify, gotifyServerUrl: "ftp://gotify.local" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, gotifyServerUrl: "https://u:p@gotify.example.com" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, gotifyServerUrl: "http://gotify.local:8080" }).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, gotifyAppToken: "token with spaces" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, gotifyPriority: -1 }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, gotifyPriority: 11 }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, gotifyPriority: 0 }).success).toBe(true);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, gotifyPriority: 10 }).success).toBe(true);
  });

  it("validates Microsoft Teams webhook hosts and https", () => {
    for (const url of [
      "https://outlook.office.com/webhook/abc/IncomingWebhook/def",
      "https://contoso.webhook.office.com/webhookb2/abc",
      "https://prod-00.westus.logic.azure.com:443/workflows/abc",
      "https://default123.environment.api.powerplatform.com:443/powerautomate/automations/direct/abc",
    ]) {
      expect(createNotificationChannelSchema.safeParse({ ...teams, teamsWebhookUrl: url }).success).toBe(true);
    }
    for (const url of [
      "http://contoso.webhook.office.com/webhookb2/abc",
      "https://hooks.slack.com/services/T/B/X",
      "https://evil.example.com/webhook",
      "https://contoso.webhook.office.com",
      "https://u:p@contoso.webhook.office.com/webhookb2/abc",
    ]) {
      expect(createNotificationChannelSchema.safeParse({ ...teams, teamsWebhookUrl: url }).success).toBe(false);
    }
  });

  it("validates the PagerDuty routing key", () => {
    expect(createNotificationChannelSchema.safeParse({ ...pagerduty, pagerdutyRoutingKey: "short" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...pagerduty, pagerdutyRoutingKey: "has space in key" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...pagerduty, pagerdutyRoutingKey: "x".repeat(101) }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...pagerduty, pagerdutyRoutingKey: "R0abc_DEF-12345678" }).success).toBe(true);
  });

  it("rejects config fields belonging to other types on the new types", () => {
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, gotifyAppToken: "A.secret" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...ntfy, ntfyToken: "tk", gotifyPriority: 5 }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, ntfyTopic: "topic" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...gotify, webhookSecret: "s" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...teams, pagerdutyRoutingKey: pagerduty.pagerdutyRoutingKey }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...pagerduty, teamsWebhookUrl: teams.teamsWebhookUrl }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...slack, ntfyToken: "tk" }).success).toBe(false);
    expect(createNotificationChannelSchema.safeParse({ ...webhook, gotifyPriority: 3 }).success).toBe(false);
  });
});

describe("alert reminder + snooze validation", () => {
  const base = { name: "x", type: "http", target: "https://a.b" };

  it("defaults reminder policy on create (off, max 3, no escalation channel)", () => {
    const parsed = createMonitorSchema.parse(base);
    expect(parsed.alertReminderMinutes).toBeNull();
    expect(parsed.maxReminders).toBe(3);
    expect(parsed.escalationChannelId).toBeNull();
  });

  it("accepts reminder policy bounds", () => {
    const parsed = createMonitorSchema.parse({
      ...base,
      alertReminderMinutes: 15,
      maxReminders: 5,
      escalationChannelId: "99999999-9999-9999-9999-999999999999",
    });
    expect(parsed.alertReminderMinutes).toBe(15);
    expect(parsed.maxReminders).toBe(5);
    expect(parsed.escalationChannelId).toBe("99999999-9999-9999-9999-999999999999");
    expect(createMonitorSchema.safeParse({ ...base, alertReminderMinutes: 1, maxReminders: 1 }).success).toBe(true);
    expect(createMonitorSchema.safeParse({ ...base, alertReminderMinutes: 1440, maxReminders: 10 }).success).toBe(true);
  });

  it("rejects out-of-bounds reminder fields and bad channel ids", () => {
    expect(createMonitorSchema.safeParse({ ...base, alertReminderMinutes: 0 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, alertReminderMinutes: 1441 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, alertReminderMinutes: 1.5 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, maxReminders: 0 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, maxReminders: 11 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, escalationChannelId: "nope" }).success).toBe(false);
  });

  it("accepts reminder policy patches (including null clears)", () => {
    expect(updateMonitorSchema.safeParse({ alertReminderMinutes: 30 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ alertReminderMinutes: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ maxReminders: 1 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ escalationChannelId: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ alertReminderMinutes: 0 }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ maxReminders: 11 }).success).toBe(false);
  });

  it("validates snooze duration bounds (15..43200) and reason length", () => {
    expect(snoozeMonitorSchema.safeParse({ durationMinutes: 15 }).success).toBe(true);
    expect(snoozeMonitorSchema.safeParse({ durationMinutes: 43200, reason: "maintenance" }).success).toBe(true);
    expect(snoozeMonitorSchema.safeParse({ durationMinutes: 60, reason: null }).success).toBe(true);
    expect(snoozeMonitorSchema.safeParse({ durationMinutes: 14 }).success).toBe(false);
    expect(snoozeMonitorSchema.safeParse({ durationMinutes: 43201 }).success).toBe(false);
    expect(snoozeMonitorSchema.safeParse({ durationMinutes: 60.5 }).success).toBe(false);
    expect(snoozeMonitorSchema.safeParse({ durationMinutes: 60, reason: "x".repeat(501) }).success).toBe(false);
    expect(snoozeMonitorSchema.safeParse({ durationMinutes: 60, reason: "x".repeat(500) }).success).toBe(true);
    expect(snoozeMonitorSchema.safeParse({}).success).toBe(false);
  });
});

describe("createMonitorSchema — gRPC, WebSocket, WHOIS and SMTP monitors", () => {
  it("accepts a gRPC monitor with host, port, service and TLS options", () => {
    const parsed = createMonitorSchema.parse({
      name: "health",
      type: "grpc",
      target: "grpc.example.com",
      port: 443,
      grpcService: "  my.package.Health  ",
      grpcTls: true,
      ignoreTlsErrors: true,
    });
    expect(parsed).toMatchObject({
      type: "grpc",
      target: "grpc.example.com",
      port: 443,
      grpcService: "my.package.Health",
      grpcTls: true,
      ignoreTlsErrors: true,
    });
    const defaults = createMonitorSchema.parse({
      name: "plain",
      type: "grpc",
      target: "127.0.0.1",
      port: 50051,
    });
    expect(defaults.grpcService).toBeNull();
    expect(defaults.grpcTls).toBe(false);
  });

  it("validates gRPC port/target and rejects grpc fields on other types", () => {
    expect(
      createMonitorSchema.safeParse({ name: "g", type: "grpc", target: "grpc.example.com" }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "g",
        type: "grpc",
        target: "https://grpc.example.com",
        port: 443,
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "g",
        type: "grpc",
        target: "grpc.example.com",
        port: 443,
        grpcService: "",
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "http",
        type: "http",
        target: "https://example.com",
        grpcService: "svc",
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "http",
        type: "http",
        target: "https://example.com",
        grpcTls: true,
      }).success,
    ).toBe(false);
    // explicit false defaults are harmless on other types
    expect(
      createMonitorSchema.safeParse({
        name: "http",
        type: "http",
        target: "https://example.com",
        grpcTls: false,
      }).success,
    ).toBe(true);
  });

  it("accepts WebSocket ws:// and wss:// URLs with headers", () => {
    const ws = createMonitorSchema.parse({
      name: "socket",
      type: "websocket",
      target: "ws://example.com:8080/socket?x=1",
      httpHeaders: { Authorization: "Bearer secret", "X-Trace": "1" },
      ignoreTlsErrors: true,
    });
    expect(ws.target).toBe("ws://example.com:8080/socket?x=1");
    expect(ws.httpHeaders).toEqual({ Authorization: "Bearer secret", "X-Trace": "1" });
    expect(ws.ignoreTlsErrors).toBe(true);
    expect(
      createMonitorSchema.safeParse({
        name: "secure",
        type: "websocket",
        target: "wss://example.com/live",
      }).success,
    ).toBe(true);
  });

  it("rejects non-ws schemes and http-only fields on websocket monitors", () => {
    for (const target of ["http://example.com", "https://example.com", "ws://", "not a url"]) {
      expect(
        createMonitorSchema.safeParse({ name: "ws", type: "websocket", target }).success,
      ).toBe(false);
    }
    expect(
      createMonitorSchema.safeParse({
        name: "ws",
        type: "websocket",
        target: "ws://example.com",
        httpMethod: "POST",
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "ws",
        type: "websocket",
        target: "ws://example.com",
        keyword: "ok",
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "ws",
        type: "websocket",
        target: "ws://example.com",
        httpBody: "x",
      }).success,
    ).toBe(false);
    // httpHeaders remains http/websocket-only
    expect(
      createMonitorSchema.safeParse({
        name: "tcp",
        type: "tcp",
        target: "db.internal",
        port: 5432,
        httpHeaders: { "X-A": "1" },
      }).success,
    ).toBe(false);
  });

  it("accepts WHOIS monitors with domain, server override and reminder days", () => {
    const parsed = createMonitorSchema.parse({
      name: "domain",
      type: "whois",
      target: "example.com",
      whoisServer: "whois.verisign-grs.com",
      expiryReminderDays: 45,
      port: 43,
    });
    expect(parsed).toMatchObject({
      type: "whois",
      target: "example.com",
      whoisServer: "whois.verisign-grs.com",
      expiryReminderDays: 45,
      port: 43,
    });
    const defaults = createMonitorSchema.parse({
      name: "domain",
      type: "whois",
      target: "example.co.uk",
    });
    expect(defaults.whoisServer).toBeNull();
    expect(defaults.expiryReminderDays).toBeUndefined();
  });

  it("validates WHOIS targets/servers and rejects whois fields on other types", () => {
    for (const target of ["localhost", "https://example.com", "example.com/path", "bad host"]) {
      expect(
        createMonitorSchema.safeParse({ name: "w", type: "whois", target }).success,
      ).toBe(false);
    }
    expect(
      createMonitorSchema.safeParse({
        name: "w",
        type: "whois",
        target: "example.com",
        whoisServer: "https://whois.example.com",
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "w",
        type: "whois",
        target: "example.com",
        whoisServer: "bad host",
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "dns",
        type: "dns",
        target: "example.com",
        dnsRecordType: "A",
        whoisServer: "whois.example.com",
      }).success,
    ).toBe(false);
    // Kept permissive for backwards compatibility: expiryReminderDays on other
    // types is accepted and ignored (workspace-config exports round-trip).
    expect(
      createMonitorSchema.safeParse({
        name: "http",
        type: "http",
        target: "https://example.com",
        expiryReminderDays: 30,
      }).success,
    ).toBe(true);
  });

  it("accepts SMTP monitors with default or explicit port and STARTTLS", () => {
    const defaults = createMonitorSchema.parse({
      name: "mail",
      type: "smtp",
      target: "smtp.example.com",
    });
    expect(defaults.port).toBeUndefined();
    expect(defaults.smtpStartTls).toBe(false);
    const explicit = createMonitorSchema.parse({
      name: "mail",
      type: "smtp",
      target: "127.0.0.1",
      port: 2525,
      smtpStartTls: true,
      ignoreTlsErrors: true,
    });
    expect(explicit.port).toBe(2525);
    expect(explicit.smtpStartTls).toBe(true);
  });

  it("validates SMTP targets and rejects smtp fields on other types", () => {
    expect(
      createMonitorSchema.safeParse({
        name: "mail",
        type: "smtp",
        target: "smtp.example.com:25",
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "mail",
        type: "smtp",
        target: "https://smtp.example.com",
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "mail",
        type: "smtp",
        target: "smtp.example.com",
        port: 70000,
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "tcp",
        type: "tcp",
        target: "db.internal",
        port: 5432,
        smtpStartTls: true,
      }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({
        name: "mail",
        type: "smtp",
        target: "smtp.example.com",
        grpcService: "svc",
      }).success,
    ).toBe(false);
  });

  it("accepts new monitor type fields in update patches", () => {
    expect(updateMonitorSchema.safeParse({ grpcService: "svc" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ grpcService: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ grpcTls: true }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ grpcTls: null }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ whoisServer: "whois.example.com" }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ whoisServer: null }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ whoisServer: "bad host" }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ smtpStartTls: true }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ smtpStartTls: null }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ httpHeaders: { "X-Test": "1" } }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ httpHeaders: null }).success).toBe(true);
  });
});

describe("minFailedRegions validation", () => {
  it("defaults minFailedRegions to 1 and bounds it to 1..10", () => {
    const parsed = createMonitorSchema.parse({ name: "x", type: "http", target: "https://a.b" });
    expect(parsed.minFailedRegions).toBe(1);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", minFailedRegions: 2 }).success,
    ).toBe(true);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", minFailedRegions: 10 }).success,
    ).toBe(true);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", minFailedRegions: 0 }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", minFailedRegions: 11 }).success,
    ).toBe(false);
    expect(
      createMonitorSchema.safeParse({ name: "x", type: "http", target: "https://a.b", minFailedRegions: 1.5 }).success,
    ).toBe(false);
  });

  it("keeps push monitors region-less (minFailedRegions must be 1)", () => {
    expect(createMonitorSchema.parse({ name: "cron", type: "push" }).minFailedRegions).toBe(1);
    expect(createMonitorSchema.safeParse({ name: "cron", type: "push", minFailedRegions: 1 }).success).toBe(true);
    expect(createMonitorSchema.safeParse({ name: "cron", type: "push", minFailedRegions: 2 }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ minFailedRegions: 3 }).success).toBe(true);
    expect(updateMonitorSchema.safeParse({ minFailedRegions: 0 }).success).toBe(false);
  });
});

describe("updateStatusPageSchema monitorOverrides", () => {
  const MONITOR_ID = "33333333-3333-3333-3333-333333333333";

  it("trims overrides and converts blanks/null to null", () => {
    const parsed = updateStatusPageSchema.parse({
      monitorOverrides: [
        { monitorId: MONITOR_ID, displayName: "  Public API  ", description: " Core API " },
        { monitorId: "44444444-4444-4444-4444-444444444444", displayName: "   ", description: null },
      ],
    });
    expect(parsed.monitorOverrides).toEqual([
      { monitorId: MONITOR_ID, displayName: "Public API", description: "Core API" },
      { monitorId: "44444444-4444-4444-4444-444444444444", displayName: null, description: null },
    ]);
  });

  it("keeps omitted fields undefined so partial updates do not clear them", () => {
    const parsed = updateStatusPageSchema.parse({
      monitorOverrides: [{ monitorId: MONITOR_ID, displayName: "Name" }],
    });
    expect(parsed.monitorOverrides?.[0]?.description).toBeUndefined();
  });

  it("rejects over-limit text and duplicate monitor ids", () => {
    expect(
      updateStatusPageSchema.safeParse({
        monitorOverrides: [{ monitorId: MONITOR_ID, displayName: "x".repeat(101) }],
      }).success,
    ).toBe(false);
    expect(
      updateStatusPageSchema.safeParse({
        monitorOverrides: [{ monitorId: MONITOR_ID, description: "x".repeat(501) }],
      }).success,
    ).toBe(false);
    expect(
      updateStatusPageSchema.safeParse({
        monitorOverrides: [
          { monitorId: MONITOR_ID, displayName: "A" },
          { monitorId: MONITOR_ID, displayName: "B" },
        ],
      }).success,
    ).toBe(false);
  });
});
