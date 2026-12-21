import { describe, expect, it } from "vitest";
import type { Monitor } from "./api";
import {
  buildMonitorPayload,
  monitorTargetLabel,
  monitorTypeLabel,
  type MonitorFormState,
} from "./monitor-form";

function makeState(overrides: Partial<MonitorFormState> = {}): MonitorFormState {
  return {
    type: "http",
    name: "Example",
    target: "https://example.com",
    port: "",
    intervalSeconds: "60",
    timeoutSeconds: "30",
    failureThreshold: "1",
    minFailedRegions: "1",
    expiryReminderDays: "30",
    ignoreTlsErrors: false,
    keyword: "",
    invertKeyword: false,
    dnsRecordType: "A",
    dnsExpectedValue: "",
    httpMethod: "GET",
    httpHeaders: [],
    httpBody: "",
    httpExpectedStatus: "",
    graceSeconds: "",
    cronExpression: "",
    cronTimezone: "UTC",
    maxRunSeconds: "",
    grpcService: "",
    grpcTls: false,
    whoisServer: "",
    smtpStartTls: false,
    channelIds: [],
    legacyEmail: false,
    legacySlack: false,
    legacyTelegram: false,
    notifyEmail: "",
    slackWebhookUrl: "",
    telegramChatId: "",
    ...overrides,
  };
}

describe("monitor form payload builder", () => {
  it("builds a gRPC creation payload with only grpc fields", () => {
    const payload = buildMonitorPayload(
      makeState({
        type: "grpc",
        name: "Health",
        target: "grpc.example.com",
        port: "443",
        grpcService: "  my.package.Health ",
        grpcTls: true,
        ignoreTlsErrors: true,
        // unrelated fields must not leak into the payload
        httpHeaders: [{ name: "X-A", value: "1" }],
        keyword: "ok",
      }),
      { editing: false },
    );
    expect(payload).toEqual({
      name: "Health",
      type: "grpc",
      target: "grpc.example.com",
      port: 443,
      intervalSeconds: 60,
      timeoutSeconds: 30,
      failureThreshold: 1,
      minFailedRegions: 1,
      notificationChannelIds: [],
      ignoreTlsErrors: true,
      grpcService: "my.package.Health",
      grpcTls: true,
    });
  });

  it("builds a WebSocket payload with custom headers and TLS option", () => {
    const payload = buildMonitorPayload(
      makeState({
        type: "websocket",
        target: "wss://ws.example.com/live",
        ignoreTlsErrors: true,
        httpHeaders: [
          { name: " Authorization ", value: "Bearer secret" },
          { name: "", value: "ignored" },
          { name: "X-Trace", value: "1" },
        ],
        httpMethod: "POST",
      }),
      { editing: false },
    );
    expect(payload).toMatchObject({
      type: "websocket",
      target: "wss://ws.example.com/live",
      ignoreTlsErrors: true,
      httpHeaders: { Authorization: "Bearer secret", "X-Trace": "1" },
    });
    expect(payload).not.toHaveProperty("httpMethod");
    expect(payload).not.toHaveProperty("port");
    expect(payload).not.toHaveProperty("keyword");
    expect(payload).not.toHaveProperty("expiryReminderDays");
  });

  it("omits empty websocket headers", () => {
    const payload = buildMonitorPayload(
      makeState({
        type: "websocket",
        target: "ws://example.com/socket",
        httpHeaders: [{ name: "  ", value: "x" }],
      }),
      { editing: false },
    );
    expect(payload.httpHeaders).toBeNull();
  });

  it("builds a WHOIS payload with reminder days and optional server", () => {
    const payload = buildMonitorPayload(
      makeState({
        type: "whois",
        target: "example.com",
        expiryReminderDays: "45",
        whoisServer: " whois.verisign-grs.com ",
      }),
      { editing: false },
    );
    expect(payload).toMatchObject({
      type: "whois",
      target: "example.com",
      expiryReminderDays: 45,
      whoisServer: "whois.verisign-grs.com",
    });
    expect(payload).not.toHaveProperty("port");
    expect(payload).not.toHaveProperty("ignoreTlsErrors");
    expect(payload).not.toHaveProperty("grpcService");

    const cleared = buildMonitorPayload(
      makeState({
        type: "whois",
        target: "example.com",
        expiryReminderDays: "",
        whoisServer: "",
      }),
      { editing: true },
    );
    expect(cleared).not.toHaveProperty("type");
    expect(cleared.expiryReminderDays).toBeNull();
    expect(cleared.whoisServer).toBeNull();
  });

  it("builds an SMTP payload with optional port and STARTTLS", () => {
    const explicit = buildMonitorPayload(
      makeState({
        type: "smtp",
        target: "smtp.example.com",
        port: "2525",
        smtpStartTls: true,
        ignoreTlsErrors: true,
      }),
      { editing: false },
    );
    expect(explicit).toMatchObject({
      type: "smtp",
      target: "smtp.example.com",
      port: 2525,
      smtpStartTls: true,
      ignoreTlsErrors: true,
    });
    expect(explicit).not.toHaveProperty("expiryReminderDays");
    expect(explicit).not.toHaveProperty("grpcTls");

    const defaultPort = buildMonitorPayload(
      makeState({ type: "smtp", target: "smtp.example.com", port: "" }),
      { editing: false },
    );
    expect(defaultPort.port).toBeNull();
    expect(defaultPort.smtpStartTls).toBe(false);
    expect(defaultPort.ignoreTlsErrors).toBe(false);
  });

  it("keeps existing type payloads intact and sends type-specific fields only when relevant", () => {
    const http = buildMonitorPayload(
      makeState({
        type: "http",
        target: "https://example.com/health",
        keyword: "OK",
        invertKeyword: true,
        httpMethod: "POST",
        httpHeaders: [{ name: "X-Api-Key", value: "secret" }],
        httpBody: '{"x":1}',
        httpExpectedStatus: "200-299",
        // other type values must be ignored
        grpcService: "svc",
        grpcTls: true,
        whoisServer: "whois.example.com",
        smtpStartTls: true,
        port: "443",
      }),
      { editing: false },
    );
    expect(http).toMatchObject({
      type: "http",
      keyword: "OK",
      invertKeyword: true,
      httpMethod: "POST",
      httpHeaders: { "X-Api-Key": "secret" },
      httpBody: '{"x":1}',
      httpExpectedStatus: "200-299",
    });
    expect(http).not.toHaveProperty("port");
    expect(http).not.toHaveProperty("grpcService");
    expect(http).not.toHaveProperty("whoisServer");
    expect(http).not.toHaveProperty("smtpStartTls");
    expect(http).not.toHaveProperty("ignoreTlsErrors");

    const dns = buildMonitorPayload(
      makeState({
        type: "dns",
        target: "example.com",
        dnsRecordType: "TXT",
        dnsExpectedValue: "v=spf1",
      }),
      { editing: true },
    );
    expect(dns).toMatchObject({
      target: "example.com",
      dnsRecordType: "TXT",
      dnsExpectedValue: "v=spf1",
    });
    expect(dns).not.toHaveProperty("type");
    expect(dns).not.toHaveProperty("httpHeaders");

    const ssl = buildMonitorPayload(
      makeState({
        type: "ssl",
        target: "example.com",
        expiryReminderDays: "14",
        ignoreTlsErrors: true,
      }),
      { editing: false },
    );
    expect(ssl).toMatchObject({
      type: "ssl",
      expiryReminderDays: 14,
      ignoreTlsErrors: true,
    });

    const push = buildMonitorPayload(
      makeState({
        type: "push",
        target: "should-not-be-sent",
        graceSeconds: "120",
      }),
      { editing: false },
    );
    expect(push).not.toHaveProperty("target");
    expect(push).not.toHaveProperty("httpHeaders");
    expect(push.graceSeconds).toBe(120);
  });

  it("builds push schedule fields and clears timezone when cron is empty", () => {
    const scheduled = buildMonitorPayload(
      makeState({
        type: "push",
        graceSeconds: "300",
        cronExpression: " 0 2 * * * ",
        cronTimezone: " Europe/Berlin ",
        maxRunSeconds: "600",
      }),
      { editing: false },
    );
    expect(scheduled).toMatchObject({
      type: "push",
      graceSeconds: 300,
      cronExpression: "0 2 * * *",
      cronTimezone: "Europe/Berlin",
      maxRunSeconds: 600,
    });

    const simple = buildMonitorPayload(
      makeState({
        type: "push",
        cronExpression: "   ",
        cronTimezone: "",
        maxRunSeconds: "",
      }),
      { editing: false },
    );
    expect(simple).toMatchObject({
      cronExpression: null,
      cronTimezone: null,
      maxRunSeconds: null,
    });

    const defaultTz = buildMonitorPayload(
      makeState({ type: "push", cronExpression: "0 * * * *", cronTimezone: "  " }),
      { editing: false },
    );
    expect(defaultTz.cronTimezone).toBe("UTC");
  });

  it("clamps the failure threshold and handles legacy notification fields", () => {
    const high = buildMonitorPayload(
      makeState({ failureThreshold: "99", intervalSeconds: "120", timeoutSeconds: "10" }),
      { editing: false },
    );
    expect(high.failureThreshold).toBe(10);
    expect(high.intervalSeconds).toBe(120);
    expect(high.timeoutSeconds).toBe(10);
    const low = buildMonitorPayload(makeState({ failureThreshold: "0" }), { editing: false });
    expect(low.failureThreshold).toBe(1);
    const fallback = buildMonitorPayload(makeState({ failureThreshold: "NaN" }), { editing: false });
    expect(fallback.failureThreshold).toBe(1);

    const edit = buildMonitorPayload(
      makeState({
        type: "http",
        legacyEmail: true,
        legacySlack: true,
        legacyTelegram: true,
        notifyEmail: " ops@example.com ",
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
        telegramChatId: "-1001",
      }),
      { editing: true },
    );
    expect(edit).toMatchObject({
      notifyEmail: "ops@example.com",
      slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      telegramChatId: "-1001",
    });
    const createWithLegacy = buildMonitorPayload(
      makeState({ legacyEmail: true, notifyEmail: "ops@example.com" }),
      { editing: false },
    );
    expect(createWithLegacy).not.toHaveProperty("notifyEmail");
  });

  it("formats monitor type labels and target summaries", () => {
    expect(monitorTypeLabel("grpc")).toBe("gRPC health");
    expect(monitorTypeLabel("websocket")).toBe("WebSocket");
    expect(monitorTypeLabel("whois")).toBe("WHOIS expiry");
    expect(monitorTypeLabel("smtp")).toBe("SMTP handshake");
    expect(monitorTypeLabel("unknown")).toBe("unknown");

    const base = { port: null, dnsRecordType: null } as Pick<
      Monitor,
      "type" | "target" | "port" | "dnsRecordType"
    >;
    expect(monitorTargetLabel({ ...base, type: "grpc", target: "grpc.example.com", port: 443 })).toBe(
      "grpc.example.com:443",
    );
    expect(monitorTargetLabel({ ...base, type: "tcp", target: "db.internal", port: null })).toBe(
      "db.internal:?",
    );
    expect(monitorTargetLabel({ ...base, type: "smtp", target: "smtp.example.com", port: null })).toBe(
      "smtp.example.com:25",
    );
    expect(monitorTargetLabel({ ...base, type: "smtp", target: "smtp.example.com", port: 2525 })).toBe(
      "smtp.example.com:2525",
    );
    expect(
      monitorTargetLabel({ ...base, type: "dns", target: "example.com", dnsRecordType: "MX" }),
    ).toBe("example.com (MX)");
    expect(monitorTargetLabel({ ...base, type: "whois", target: "example.com" })).toBe(
      "example.com",
    );
  });
});

describe("minFailedRegions payload", () => {
  it("sends the normalized confirming-regions value for active monitor types", () => {
    const payload = buildMonitorPayload(
      makeState({ type: "http", target: "https://example.com", minFailedRegions: " 2 " }),
      { editing: false },
    );
    expect(payload.minFailedRegions).toBe(2);

    const clampedHigh = buildMonitorPayload(
      makeState({ type: "tcp", target: "db.internal", port: "5432", minFailedRegions: "99" }),
      { editing: true },
    );
    expect(clampedHigh.minFailedRegions).toBe(10);

    const clampedLow = buildMonitorPayload(
      makeState({ type: "ssl", target: "example.com", minFailedRegions: "0" }),
      { editing: true },
    );
    expect(clampedLow.minFailedRegions).toBe(1);
  });

  it("forces push/heartbeat monitors to keep the region-less default 1", () => {
    const payload = buildMonitorPayload(
      makeState({ type: "push", minFailedRegions: "4", cronExpression: "*/5 * * * *" }),
      { editing: false },
    );
    expect(payload.minFailedRegions).toBe(1);
  });
});
