import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTelegramSender,
  escapeTelegramHtml,
  incidentTelegramMessage,
  loadTelegramToken,
  notifyTelegram,
} from "./notify-telegram";

const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };

describe("loadTelegramToken", () => {
  it("returns null when unset", () => {
    expect(loadTelegramToken({})).toBeNull();
  });

  it("returns null for whitespace-only values", () => {
    expect(loadTelegramToken({ TELEGRAM_BOT_TOKEN: "   " })).toBeNull();
  });

  it("returns the token when set", () => {
    expect(loadTelegramToken({ TELEGRAM_BOT_TOKEN: "123:abc" })).toBe("123:abc");
  });
});

describe("escapeTelegramHtml", () => {
  it("escapes HTML special characters", () => {
    expect(escapeTelegramHtml("a<b>&c\"d")).toBe("a&lt;b&gt;&amp;c&quot;d");
  });
});

describe("incidentTelegramMessage", () => {
  it("builds a down message with the escaped error", () => {
    const text = incidentTelegramMessage(monitor, "opened", { responseTimeMs: null, error: "HTTP <500>" });
    expect(text).toContain("DOWN");
    expect(text).toContain("HTTP &lt;500&gt;");
    expect(text).toContain("<code>https://example.com</code>");
  });

  it("builds a recovery message with the response time", () => {
    const text = incidentTelegramMessage(monitor, "resolved", { responseTimeMs: 87, error: null });
    expect(text).toContain("back UP");
    expect(text).toContain("87 ms");
  });

  it("appends the link when provided", () => {
    const text = incidentTelegramMessage(
      monitor,
      "opened",
      { responseTimeMs: null, error: "x" },
      "https://dash.example/monitors/m1",
    );
    expect(text).toContain("https://dash.example/monitors/m1");
  });

  it("escapes the monitor name and target", () => {
    const text = incidentTelegramMessage(
      { ...monitor, name: "a<b" },
      "opened",
      { responseTimeMs: null, error: null },
    );
    expect(text).toContain("a&lt;b");
  });

  it("renders DEGRADED / recovered messages for performance incidents", () => {
    const opened = incidentTelegramMessage(monitor, "opened", {
      responseTimeMs: 1200,
      error: "slow",
      kind: "performance",
    });
    expect(opened).toContain("DEGRADED");
    expect(opened).toContain("Issue: slow");
    expect(opened).toContain("1200 ms");

    const resolved = incidentTelegramMessage(monitor, "resolved", {
      responseTimeMs: 90,
      error: null,
      kind: "performance",
    });
    expect(resolved).toContain("back to normal");
  });
});

describe("notifyTelegram", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts an HTML sendMessage payload to the bot API", async () => {
    const ok = await notifyTelegram("123:abc", "-10042", monitor, "opened", {
      responseTimeMs: null,
      error: "HTTP 500",
    });
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://api.telegram.org/bot123:abc/sendMessage");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.chat_id).toBe("-10042");
    expect(body.parse_mode).toBe("HTML");
    expect(String(body.text)).toContain("DOWN");
  });

  it("retries 5xx with backoff and reports failure when attempts are exhausted", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: false }), { status: 500 }));
    const sleeps: number[] = [];
    const ok = await notifyTelegram(
      "123:abc",
      "-10042",
      monitor,
      "resolved",
      { responseTimeMs: 1, error: null },
      {
        retryDelayMs: 5,
        maxAttempts: 3,
        random: () => 1,
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([5, 10]);
  });

  it("returns false on network error", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const ok = await notifyTelegram(
      "123:abc",
      "-10042",
      monitor,
      "opened",
      { responseTimeMs: null, error: null },
      { retryDelayMs: 1, maxAttempts: 2, sleep: () => Promise.resolve() },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("createTelegramSender binds the token", async () => {
    const send = createTelegramSender("999:xyz");
    const ok = await send("-1", monitor, "opened", { responseTimeMs: null, error: null });
    expect(ok).toBe(true);
    const [url] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toContain("bot999:xyz/sendMessage");
  });
});

describe("reminder messages", () => {
  it("includes reminder metadata and escalation state", () => {
    const text = incidentTelegramMessage(
      monitor,
      "reminder",
      { responseTimeMs: null, error: "HTTP 500" },
      "https://dash.example/monitors/m1",
      { number: 2, max: 3, intervalMinutes: 15, escalated: false },
    );
    expect(text).toContain("Reminder 2/3");
    expect(text).toContain("still DOWN");
    expect(text).toContain("Reminder 2 of 3");
    expect(text).not.toContain("escalated");
  });
});
