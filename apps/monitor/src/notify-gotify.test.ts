import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  gotifyMessageUrl,
  incidentGotifyPayload,
  notifyGotify,
  sendGotifyTest,
  testGotifyPayload,
} from "./notify-gotify";

const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };
const config = {
  serverUrl: "https://gotify.example.com/",
  appToken: "A.secret",
  priority: 8,
};

describe("gotify payload builders", () => {
  it("builds the /message URL with trailing slash handling", () => {
    expect(gotifyMessageUrl("https://gotify.example.com")).toBe("https://gotify.example.com/message");
    expect(gotifyMessageUrl("https://gotify.example.com/gotify/")).toBe("https://gotify.example.com/gotify/message");
  });

  it("builds an incident payload with title, message, priority, click extras and link", () => {
    const payload = incidentGotifyPayload(
      monitor,
      "opened",
      { responseTimeMs: null, error: "HTTP 500" },
      8,
      "https://dash.example/monitors/m1",
    );
    expect(payload).toMatchObject({
      title: "example is DOWN",
      priority: 8,
      extras: { "client::notification": { click: { url: "https://dash.example/monitors/m1" } } },
    });
    expect(String(payload.message)).toContain("Error: HTTP 500");
    expect(String(payload.message)).toContain("https://example.com (http)");
  });

  it("builds a recovery payload without priority when unset", () => {
    const payload = incidentGotifyPayload(monitor, "resolved", { responseTimeMs: 12, error: null });
    expect(payload.title).toBe("example is back UP");
    expect(String(payload.message)).toContain("Response time: 12 ms");
    expect(payload.priority).toBeUndefined();
    expect(payload.extras).toBeUndefined();
  });

  it("renders DEGRADED / recovered payloads for performance incidents", () => {
    const opened = incidentGotifyPayload(monitor, "opened", {
      responseTimeMs: 1200,
      error: "slow",
      kind: "performance",
    });
    expect(opened.title).toBe("example is DEGRADED");
    expect(String(opened.message)).toContain("Issue: slow");
    expect(String(opened.message)).toContain("Response time: 1200 ms");

    const resolved = incidentGotifyPayload(monitor, "resolved", {
      responseTimeMs: 90,
      error: null,
      kind: "performance",
    });
    expect(resolved.title).toBe("example is back to normal");
  });

  it("builds the test payload with optional priority", () => {
    expect(testGotifyPayload("Gotify ops", 5)).toMatchObject({
      title: "StaysGreen test - Gotify ops",
      priority: 5,
    });
    expect(testGotifyPayload("Gotify ops").priority).toBeUndefined();
  });
});

describe("notifyGotify / sendGotifyTest", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts JSON to /message with the X-Gotify-Key header", async () => {
    const ok = await notifyGotify(config, monitor, "opened", { responseTimeMs: null, error: "HTTP 500" }, {}, "https://dash/m1");
    expect(ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://gotify.example.com/message");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Gotify-Key"]).toBe("A.secret");
    expect(headers["content-type"]).toBe("application/json");
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.title).toBe("example is DOWN");
    expect(body.priority).toBe(8);
  });

  it("sends the test notification", async () => {
    const ok = await sendGotifyTest(config, "Gotify ops");
    expect(ok).toBe(true);
    const [, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.title).toBe("StaysGreen test - Gotify ops");
    expect(String(body.message)).toContain('channel "Gotify ops" is working.');
  });

  it("does not retry permanent 4xx", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const ok = await notifyGotify(config, monitor, "resolved", { responseTimeMs: 1, error: null }, { sleep });
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("retries 5xx and returns false when exhausted", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 502 }));
    const ok = await notifyGotify(config, monitor, "opened", { responseTimeMs: null, error: "x" }, {
      maxAttempts: 2,
      retryDelayMs: 5,
      random: () => 1,
      sleep: () => Promise.resolve(),
    });
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
