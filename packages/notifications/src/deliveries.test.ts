import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildIncidentDeliveryPayload,
  buildTestDeliveryPayload,
  createDeliveryRecorder,
  deliverWithRetry,
  deliverWithRetryDetailed,
  incidentEmailMessage,
  sanitizeDeliveryError,
  sanitizeDeliveryPayload,
  sanitizeDeliveryRecord,
  testDiscordPayload,
  testEmailMessage,
  testSlackPayload,
  testTelegramPayload,
  incidentTelegramPayload,
  testWebhookPayload,
  type NotificationDeliveryRecordInput,
} from "./index";

const monitor = {
  id: "m1",
  name: "My site",
  target: "https://user:pass@example.com/health?token=supersecret123&page=1",
  type: "http",
};

describe("delivery sanitization", () => {
  it("redacts Slack/Discord/Telegram webhook tokens, credentials and query tokens", () => {
    const slack = sanitizeDeliveryError(
      "POST https://hooks.slack.com/services/T000/B000/SECRETSECRET failed",
    );
    expect(slack).not.toContain("SECRETSECRET");
    expect(slack).toContain("https://hooks.slack.com/services/[redacted]");

    const discord = sanitizeDeliveryError(
      "upstream said https://discord.com/api/webhooks/123456/verysecret",
    );
    expect(discord).not.toContain("verysecret");
    expect(discord).toContain("https://discord.com/api/webhooks/[redacted]");

    const telegram = sanitizeDeliveryError(
      "request to https://api.telegram.org/bot123456:ABCdefGHIjklMNO/sendMessage failed",
    );
    expect(telegram).not.toContain("ABCdefGHIjklMNO");
    expect(telegram).toContain("https://api.telegram.org/bot[redacted]/sendMessage");

    const creds = sanitizeDeliveryError("fetch https://alice:hunter2@example.com/path?x=1");
    expect(creds).not.toContain("hunter2");
    expect(creds).not.toContain("alice");
    expect(creds).toContain("[redacted]@example.com/path?x=1");

    const query = sanitizeDeliveryError("failed https://example.com/hook?token=abc123&foo=bar");
    expect(query).not.toContain("abc123");
    expect(query).toContain("token=[redacted]");
    expect(query).toContain("foo=bar");
  });

  it("redacts bearer tokens, bot tokens and key/value secrets in free text", () => {
    const text = sanitizeDeliveryError(
      "Authorization: Bearer abc.def.ghi token=topsecret password: hunter2 bot 123456789:ABCDEFGHIJKLMNOPQRST",
    );
    expect(text).not.toContain("abc.def.ghi");
    expect(text).not.toContain("topsecret");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("ABCDEFGHIJKLMNOPQRST");
  });

  it("strips control characters, collapses whitespace and bounds the excerpt", () => {
    const long = `line1\n\tline2   ${"x".repeat(1000)}`;
    const sanitized = sanitizeDeliveryError(long, 80)!;
    expect(sanitized.length).toBeLessThanOrEqual(80);
    expect(sanitized).not.toContain("\n");
    expect(sanitized).not.toContain("\t");
    expect(sanitized.endsWith("…")).toBe(true);
    expect(sanitizeDeliveryError("   ")).toBeNull();
    expect(sanitizeDeliveryError(null)).toBeNull();
  });

  it("builds a secret-free incident payload snapshot", () => {
    const payload = buildIncidentDeliveryPayload({
      event: "incident_opened",
      monitor,
      outcome: { responseTimeMs: 12, error: "failed https://hooks.slack.com/services/T/B/SECRET?token=abc" },
      link: "https://dash.example/monitors/m1?token=linksecret",
    });
    expect(payload.event).toBe("incident_opened");
    expect(payload.kind).toBe("incident");
    expect(payload.monitor?.target).toContain("example.com/health");
    expect(payload.monitor?.target).not.toContain("supersecret123");
    expect(payload.monitor?.target).not.toContain("pass");
    expect(payload.outcome?.error).not.toContain("SECRET");
    expect(payload.outcome?.error).not.toContain("abc");
    expect(payload.link).not.toContain("linksecret");
    expect(JSON.stringify(payload)).not.toContain("supersecret123");
  });

  it("builds a test payload and re-sanitizes arbitrary extra keys away", () => {
    const testPayload = buildTestDeliveryPayload("Ops Slack");
    expect(testPayload).toEqual({
      version: 1,
      kind: "test",
      event: "test",
      channelName: "Ops Slack",
    });
    const dirty = {
      ...testPayload,
      channelName: "Ops https://hooks.slack.com/services/T/B/SECRET",
      webhookSecret: "should-be-dropped",
    } as unknown as typeof testPayload;
    const sanitized = sanitizeDeliveryPayload(dirty);
    expect(JSON.stringify(sanitized)).not.toContain("SECRET");
    expect(JSON.stringify(sanitized)).not.toContain("should-be-dropped");
  });

  it("sanitizes full records: status, http code, attempts, duration and error", () => {
    const record: NotificationDeliveryRecordInput = {
      workspaceId: "ws1",
      channelId: "ch1",
      channelName: "Ops",
      channelType: "slack",
      monitorId: "m1",
      incidentId: null,
      eventType: "incident_opened",
      status: "failed",
      httpStatus: 500,
      errorMessage: "HTTP 500 token=abc123",
      attemptCount: 2,
      durationMs: 420.7,
      payload: buildIncidentDeliveryPayload({
        event: "incident_opened",
        monitor,
        outcome: { responseTimeMs: 1, error: "boom" },
      }),
    };
    const sanitized = sanitizeDeliveryRecord(record);
    expect(sanitized.httpStatus).toBe(500);
    expect(sanitized.attemptCount).toBe(2);
    expect(sanitized.durationMs).toBe(421);
    expect(sanitized.errorMessage).not.toContain("abc123");
    expect(sanitizeDeliveryRecord({ ...record, status: "success", errorMessage: "ignored" }).errorMessage).toBeNull();
    expect(sanitizeDeliveryRecord({ ...record, httpStatus: 999 }).httpStatus).toBeNull();
  });
});

describe("createDeliveryRecorder", () => {
  const baseRecord = (): NotificationDeliveryRecordInput => ({
    workspaceId: "ws1",
    channelId: "ch1",
    channelName: "Ops",
    channelType: "slack",
    monitorId: "m1",
    incidentId: "i1",
    eventType: "incident_opened",
    status: "success",
    httpStatus: 200,
    errorMessage: null,
    attemptCount: 1,
    durationMs: 10,
    payload: buildIncidentDeliveryPayload({
      event: "incident_opened",
      monitor,
      outcome: { responseTimeMs: 1, error: null },
    }),
    retriedFromId: null,
  });

  it("sanitizes input before calling the sink", async () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    const recorder = createDeliveryRecorder(sink);
    await recorder.record({
      ...baseRecord(),
      status: "failed",
      errorMessage: "https://hooks.slack.com/services/T/B/SECRET",
    });
    expect(sink).toHaveBeenCalledTimes(1);
    const entry = sink.mock.calls[0]![0] as NotificationDeliveryRecordInput;
    expect(entry.errorMessage).not.toContain("SECRET");
  });

  it("swallows sink failures and reports them via onError", async () => {
    const onError = vi.fn();
    const recorder = createDeliveryRecorder(
      async () => {
        throw new Error("db down");
      },
      { onError },
    );
    await expect(recorder.record(baseRecord())).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("times out a hanging sink without throwing", async () => {
    vi.useFakeTimers();
    try {
      const onError = vi.fn();
      const recorder = createDeliveryRecorder(
        () => new Promise<never>(() => undefined),
        { timeoutMs: 50, onError },
      );
      const promise = recorder.record(baseRecord());
      await vi.advanceTimersByTimeAsync(60);
      await expect(promise).resolves.toBeUndefined();
      expect(onError).toHaveBeenCalledTimes(1);
      expect((onError.mock.calls[0]![0] as Error).message).toContain("timed out");
    } finally {
      vi.useRealTimers();
    }
  });

  it("swallows onError callback failures too", async () => {
    const recorder = createDeliveryRecorder(
      () => {
        throw new Error("boom");
      },
      {
        onError: () => {
          throw new Error("logger broken");
        },
      },
    );
    await expect(recorder.record(baseRecord())).resolves.toBeUndefined();
  });
});

describe("deliverWithRetryDetailed", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports status 200 and one attempt on success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
    const onResult = vi.fn();
    const report = await deliverWithRetryDetailed("https://example.com/hook", { a: 1 }, { onResult });
    expect(report).toMatchObject({ ok: true, httpStatus: 200, error: null, attempts: 1 });
    expect(report.durationMs).toBeGreaterThanOrEqual(0);
    expect(onResult).toHaveBeenCalledWith(report);
  });

  it("reports the final HTTP status and two attempts after a retry failure", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const report = await deliverWithRetryDetailed(
      "https://example.com/hook",
      { a: 1 },
      { retryDelayMs: 1, maxAttempts: 2, sleep: () => Promise.resolve() },
    );
    expect(report).toMatchObject({
      ok: false,
      httpStatus: 503,
      error: "HTTP 503",
      attempts: 2,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports sanitized network errors and abort timeouts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("connect failed to https://hooks.slack.com/services/T/B/SECRET")),
    );
    const network = await deliverWithRetryDetailed(
      "https://hooks.slack.com/services/T/B/SECRET",
      {},
      { retryDelayMs: 1, maxAttempts: 2, sleep: () => Promise.resolve() },
    );
    expect(network.ok).toBe(false);
    expect(network.httpStatus).toBeNull();
    expect(network.error).not.toContain("SECRET");
    expect(network.attempts).toBe(2);

    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abort));
    const timeout = await deliverWithRetryDetailed(
      "https://example.com/hook",
      {},
      { retryDelayMs: 1, sleep: () => Promise.resolve() },
    );
    expect(timeout.error).toBe("request timed out");
  });

  it("keeps deliverWithRetry boolean semantics and ignores observer failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    const ok = await deliverWithRetry(
      "https://example.com/hook",
      {},
      {
        onResult: () => {
          throw new Error("observer failed");
        },
      },
    );
    expect(ok).toBe(true);
  });
});

describe("shared payload / message builders", () => {
  it("builds test payloads for every channel type", () => {
    expect(testSlackPayload("Ops").text).toContain('channel "Ops" is working');
    expect(testTelegramPayload("-123", "Ops")).toMatchObject({
      chat_id: "-123",
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
    expect(testDiscordPayload("Ops").content).toContain('channel "Ops"');
    expect(testWebhookPayload("Ops")).toMatchObject({ event: "test" });
    expect(testEmailMessage("Ops").subject).toBe("Test notification — Ops");
  });

  it("builds telegram incident payloads and e-mail incident messages", () => {
    const payload = incidentTelegramPayload("-42", monitor, "opened", { responseTimeMs: null, error: "HTTP 500" });
    expect(payload.chat_id).toBe("-42");
    expect(String(payload.text)).toContain("DOWN");
    const email = incidentEmailMessage(monitor, "resolved", null);
    expect(email.subject).toContain("back up");
  });
});

describe("reminder delivery payloads", () => {
  it("maps reminder events and preserves sanitized reminder metadata", () => {
    const payload = buildIncidentDeliveryPayload({
      event: "reminder",
      monitor,
      outcome: { responseTimeMs: null, error: "HTTP 500" },
      link: "https://dash.example/monitors/m1",
      reminder: { number: 2, max: 3, intervalMinutes: 15, escalated: false },
    });
    expect(payload.event).toBe("incident_reminder");
    expect(payload.reminder).toEqual({
      number: 2,
      max: 3,
      intervalMinutes: 15,
      escalated: false,
    });
    const sanitized = sanitizeDeliveryPayload({
      ...payload,
      reminder: { number: 1, max: 3, intervalMinutes: 15, escalated: true },
    });
    expect(sanitized.reminder).toEqual({
      number: 1,
      max: 3,
      intervalMinutes: 15,
      escalated: true,
    });
  });
});
