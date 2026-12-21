import { describe, expect, it } from "vitest";
import {
  createMaintenanceWindowSchema,
  createMonitorSchema,
  createNotificationChannelSchema,
  loginSchema,
  registerSchema,
  updateMaintenanceWindowSchema,
  updateMonitorSchema,
  updateNotificationChannelSchema,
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
});
