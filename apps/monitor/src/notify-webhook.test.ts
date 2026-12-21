import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import {
  SIGNATURE_HEADER,
  incidentWebhookPayload,
  notifyWebhookChannel,
  testWebhookPayload,
  webhookSignatureHeader,
} from "./notify-webhook";

const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };

describe("incidentWebhookPayload", () => {
  it("builds the incident payload shape ({ event, monitor, outcome })", () => {
    const payload = incidentWebhookPayload(monitor, "opened", { responseTimeMs: null, error: "HTTP 500" });
    expect(payload).toEqual({
      event: "incident.opened",
      monitor,
      outcome: { responseTimeMs: null, error: "HTTP 500" },
    });
  });

  it("maps resolved to incident.resolved", () => {
    const payload = incidentWebhookPayload(monitor, "resolved", { responseTimeMs: 12, error: null });
    expect(payload.event).toBe("incident.resolved");
  });

  it("carries the performance kind for degraded incidents", () => {
    const payload = incidentWebhookPayload(monitor, "opened", {
      responseTimeMs: 1200,
      error: "Response time 1200 ms exceeded the 500 ms threshold",
      kind: "performance",
    });
    expect(payload).toEqual({
      event: "incident.opened",
      monitor,
      outcome: {
        responseTimeMs: 1200,
        error: "Response time 1200 ms exceeded the 500 ms threshold",
        kind: "performance",
      },
    });
  });
});

describe("webhookSignatureHeader", () => {
  it("formats as sha256=<hex> over the JSON.stringify of the payload", () => {
    const payload = { event: "incident.opened", monitor };
    const expected = `sha256=${createHmac("sha256", "s3cret").update(JSON.stringify(payload)).digest("hex")}`;
    expect(webhookSignatureHeader(payload, "s3cret")).toBe(expected);
  });

  it("matches a known pre-computed test vector", () => {
    // Pre-computed independently: HMAC-SHA256(key "secret-123", body
    // '{"event":"test","channel":{"name":"Ops"}}')
    const payload = { event: "test", channel: { name: "Ops" } };
    expect(webhookSignatureHeader(payload, "secret-123")).toBe(
      "sha256=5f3d917495e928c9fafd70c266d11d77ef3c2e97f5d9d4213127582512aee1cc",
    );
  });

  it("changes with the secret", () => {
    const payload = { a: 1 };
    expect(webhookSignatureHeader(payload, "a")).not.toBe(webhookSignatureHeader(payload, "b"));
  });
});

describe("testWebhookPayload", () => {
  it("marks the payload as a test and names the channel", () => {
    const payload = testWebhookPayload("Ops webhook");
    expect(payload.event).toBe("test");
    expect((payload.channel as { name: string }).name).toBe("Ops webhook");
    expect(String(payload.message)).toContain('channel "Ops webhook" is working.');
  });
});

describe("notifyWebhookChannel", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the incident payload as JSON without a signature when no secret", async () => {
    const ok = await notifyWebhookChannel("https://hooks.example/x", monitor, "opened", {
      responseTimeMs: null,
      error: "HTTP 500",
    });
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://hooks.example/x");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/json");
    expect(headers[SIGNATURE_HEADER]).toBeUndefined();
    expect(JSON.parse(init.body as string)).toMatchObject({ event: "incident.opened" });
  });

  it("adds X-Monitoring-Signature: sha256=<hmac over the exact body> when a secret is set", async () => {
    const ok = await notifyWebhookChannel(
      "https://hooks.example/x",
      monitor,
      "resolved",
      { responseTimeMs: 42, error: null },
      { secret: "s3cret" },
    );
    expect(ok).toBe(true);
    const [, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers[SIGNATURE_HEADER]).toBe(
      `sha256=${createHmac("sha256", "s3cret").update(init.body as string).digest("hex")}`,
    );
  });

  it("retries 5xx with the identical signature and reports failure when attempts are exhausted", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const sleeps: number[] = [];
    const ok = await notifyWebhookChannel(
      "https://hooks.example/x",
      monitor,
      "opened",
      { responseTimeMs: null, error: "x" },
      {
        secret: "s3cret",
        retryDelayMs: 5,
        maxAttempts: 2,
        random: () => 1,
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([5]);
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    const firstHeaders = calls[0]![1].headers as Record<string, string>;
    const secondHeaders = calls[1]![1].headers as Record<string, string>;
    expect(firstHeaders[SIGNATURE_HEADER]).toBe(secondHeaders[SIGNATURE_HEADER]);
  });

  it("does not retry a permanent 4xx", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 400 }));
    const sleeps: number[] = [];
    const ok = await notifyWebhookChannel(
      "https://hooks.example/x",
      monitor,
      "opened",
      { responseTimeMs: null, error: "x" },
      { secret: "s3cret", retryDelayMs: 5, sleep: (ms) => { sleeps.push(ms); return Promise.resolve(); } },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it("returns false on network error", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const ok = await notifyWebhookChannel(
      "https://hooks.example/x",
      monitor,
      "opened",
      { responseTimeMs: null, error: null },
      { retryDelayMs: 1, maxAttempts: 2, sleep: () => Promise.resolve() },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("reminder webhook payloads", () => {
  const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };

  it("uses event incident.reminder and includes reminder fields", () => {
    const payload = incidentWebhookPayload(monitor, "reminder", { responseTimeMs: null, error: "HTTP 500" }, {
      number: 1,
      max: 3,
      intervalMinutes: 15,
      escalated: true,
    });
    expect(payload).toEqual({
      event: "incident.reminder",
      monitor,
      outcome: { responseTimeMs: null, error: "HTTP 500" },
      reminder: { number: 1, max: 3, intervalMinutes: 15, escalated: true },
    });
  });

  it("does not add reminder to opened/resolved payloads", () => {
    expect(incidentWebhookPayload(monitor, "opened", { responseTimeMs: null, error: null })).not.toHaveProperty(
      "reminder",
    );
  });

  it("notifyWebhookChannel passes reminder to the signed payload", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const ok = await notifyWebhookChannel(
        "https://hooks.example/x",
        monitor,
        "reminder",
        { responseTimeMs: null, error: "boom" },
        {
          secret: "s3cret",
          reminder: { number: 2, max: 3, intervalMinutes: 15, escalated: false },
        },
      );
      expect(ok).toBe(true);
      const [, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { event: string; reminder: unknown };
      expect(body.event).toBe("incident.reminder");
      expect(body.reminder).toEqual({ number: 2, max: 3, intervalMinutes: 15, escalated: false });
      const headers = init.headers as Record<string, string>;
      expect(headers[SIGNATURE_HEADER]).toBe(
        `sha256=${createHmac("sha256", "s3cret").update(init.body as string).digest("hex")}`,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
