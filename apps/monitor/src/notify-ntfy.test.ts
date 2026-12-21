import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  encodeNtfyHeader,
  incidentNtfyMessage,
  notifyNtfy,
  ntfyHeaders,
  ntfyTopicUrl,
  parseNtfyTags,
  sendNtfyTest,
  testNtfyMessage,
} from "./notify-ntfy";

const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };
const config = {
  serverUrl: "https://ntfy.example.com/",
  topic: "staysgreen_alerts",
  token: "tk_secret",
  priority: 4,
  tags: "warning, rotating_light",
};

describe("ntfy helpers", () => {
  it("builds the topic URL without duplicate slashes", () => {
    expect(ntfyTopicUrl("https://ntfy.sh", "alerts")).toBe("https://ntfy.sh/alerts");
    expect(ntfyTopicUrl("https://ntfy.example.com/", "ops_1")).toBe("https://ntfy.example.com/ops_1");
  });

  it("builds incident messages for open and recovery", () => {
    const down = incidentNtfyMessage(monitor, "opened", { responseTimeMs: null, error: "HTTP 500" });
    expect(down).toContain("example is DOWN");
    expect(down).toContain("https://example.com (http)");
    expect(down).toContain("Error: HTTP 500");
    const up = incidentNtfyMessage(
      monitor,
      "resolved",
      { responseTimeMs: 42, error: null },
      "https://dash.example/monitors/m1",
    );
    expect(up).toContain("example is back UP");
    expect(up).toContain("Response time: 42 ms");
    expect(up).toContain("https://dash.example/monitors/m1");
  });

  it("normalizes tags", () => {
    expect(parseNtfyTags("warning, rotating_light ,warning,")).toEqual(["warning", "rotating_light"]);
    expect(parseNtfyTags(null)).toEqual([]);
  });

  it("renders DEGRADED / recovered messages for performance incidents", () => {
    const opened = incidentNtfyMessage(monitor, "opened", {
      responseTimeMs: 1200,
      error: "slow",
      kind: "performance",
    });
    expect(opened).toContain("DEGRADED");
    expect(opened).toContain("Issue: slow");
    expect(opened).toContain("Response time: 1200 ms");

    const resolved = incidentNtfyMessage(monitor, "resolved", {
      responseTimeMs: 90,
      error: null,
      kind: "performance",
    });
    expect(resolved).toContain("back to normal");
  });

  it("encodes non-ASCII header values with RFC 2047 and strips CR/LF", () => {
    expect(encodeNtfyHeader("plain text")).toBe("plain text");
    expect(encodeNtfyHeader("line1\r\nline2")).toBe("line1 line2");
    const encoded = encodeNtfyHeader("Überwachung 🔴");
    expect(encoded).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    const payload = encoded.slice("=?UTF-8?B?".length, -2);
    expect(Buffer.from(payload, "base64").toString("utf8")).toBe("Überwachung 🔴");
  });

  it("builds ntfy headers with auth, priority, tags and click", () => {
    const headers = ntfyHeaders(config, "example is DOWN", "https://dash.example/monitors/m1");
    expect(headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(headers.Title).toBe("example is DOWN");
    expect(headers.Authorization).toBe("Bearer tk_secret");
    expect(headers.Priority).toBe("4");
    expect(headers.Tags).toBe("warning,rotating_light");
    expect(headers.Click).toBe("https://dash.example/monitors/m1");
    const minimal = ntfyHeaders({}, "hi");
    expect(minimal.Authorization).toBeUndefined();
    expect(minimal.Priority).toBeUndefined();
    expect(minimal.Tags).toBeUndefined();
  });

  it("builds the test message", () => {
    expect(testNtfyMessage("Ops")).toContain('channel "Ops" is working.');
  });
});

describe("notifyNtfy / sendNtfyTest", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts plain text to server/topic with the configured headers", async () => {
    const ok = await notifyNtfy(config, monitor, "opened", { responseTimeMs: null, error: "HTTP 500" }, {}, "https://dash/m1");
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://ntfy.example.com/staysgreen_alerts");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tk_secret");
    expect(headers.Priority).toBe("4");
    expect(headers.Tags).toBe("warning,rotating_light");
    expect(headers.Click).toBe("https://dash/m1");
    expect(init.body).toContain("example is DOWN");
  });

  it("sends the test notification with title and body", async () => {
    const ok = await sendNtfyTest({ serverUrl: "https://ntfy.sh", topic: "ops" }, "Ops ntfy");
    expect(ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://ntfy.sh/ops");
    const headers = init.headers as Record<string, string>;
    expect(headers.Title).toBe("StaysGreen test - Ops ntfy");
    expect(headers.Authorization).toBeUndefined();
    expect(init.body).toContain('channel "Ops ntfy" is working.');
  });

  it("maps permanent 4xx to false without retrying", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 403 }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const ok = await notifyNtfy(config, monitor, "resolved", { responseTimeMs: 1, error: null }, { sleep });
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("retries 5xx with backoff and eventually reports false", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const sleeps: number[] = [];
    const ok = await notifyNtfy(config, monitor, "opened", { responseTimeMs: null, error: "x" }, {
      maxAttempts: 3,
      retryDelayMs: 5,
      random: () => 1,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([5, 10]);
  });
});
