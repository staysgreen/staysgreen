import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DISCORD_DOWN_COLOR, DISCORD_UP_COLOR, incidentDiscordPayload, notifyDiscord, testDiscordPayload } from "./notify-discord";

const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };

describe("incidentDiscordPayload", () => {
  it("builds a down embed with red integer color and error field", () => {
    const payload = incidentDiscordPayload(monitor, "opened", { responseTimeMs: null, error: "HTTP 500" });
    const embed = (payload.embeds as Array<{ title: string; color: number; fields: Array<{ name: string; value: string }> }>)[0]!;
    expect(payload.content).toContain("DOWN");
    expect(embed.title).toContain("DOWN");
    expect(embed.color).toBe(DISCORD_DOWN_COLOR);
    expect(embed.color).toBe(0xdc2626);
    expect(embed.fields.some((f) => f.name === "Error" && f.value === "HTTP 500")).toBe(true);
    // NOT the Slack format — no attachments/blocks keys anywhere
    expect(JSON.stringify(payload)).not.toContain("attachments");
    expect(JSON.stringify(payload)).not.toContain("blocks");
  });

  it("builds an up embed with green color and response time", () => {
    const payload = incidentDiscordPayload(monitor, "resolved", { responseTimeMs: 123, error: null });
    const embed = (payload.embeds as Array<{ color: number; fields: Array<{ name: string }> }>)[0]!;
    expect(payload.content).toContain("back UP");
    expect(embed.color).toBe(DISCORD_UP_COLOR);
    expect(embed.fields.some((f) => f.name === "Response time")).toBe(true);
    expect(JSON.stringify(payload)).toContain("123 ms");
  });

  it("sets the embed url to the dashboard link when provided", () => {
    const payload = incidentDiscordPayload(monitor, "opened", { responseTimeMs: null, error: "x" }, "https://dash.example/monitors/m1");
    const embed = (payload.embeds as Array<{ url?: string }>)[0]!;
    expect(embed.url).toBe("https://dash.example/monitors/m1");
  });

  it("omits the embed url when no link is available", () => {
    const payload = incidentDiscordPayload(monitor, "opened", { responseTimeMs: null, error: "x" });
    const embed = (payload.embeds as Array<{ url?: string }>)[0]!;
    expect(embed.url).toBeUndefined();
  });

  it("renders performance incidents with amber and DEGRADED wording", () => {
    const payload = incidentDiscordPayload(monitor, "opened", {
      responseTimeMs: 1200,
      error: "slow",
      kind: "performance",
    });
    const embed = (payload.embeds as Array<{ title: string; color: number }>)[0]!;
    expect(embed.title).toContain("DEGRADED");
    expect(embed.color).toBe(0xd97706);
    expect(JSON.stringify(payload)).toContain("1200 ms");

    const resolved = incidentDiscordPayload(monitor, "resolved", {
      responseTimeMs: 90,
      error: null,
      kind: "performance",
    });
    expect(resolved.content).toContain("back to normal");
  });
});

describe("testDiscordPayload", () => {
  it("builds a plain-content test message", () => {
    const payload = testDiscordPayload("Discord ops");
    expect(payload).toEqual({ content: expect.stringContaining('channel "Discord ops" is working.') });
  });
});

describe("notifyDiscord", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the { content, embeds } payload to the webhook URL", async () => {
    const ok = await notifyDiscord("https://discord.com/api/webhooks/123/abc", monitor, "opened", {
      responseTimeMs: null,
      error: "HTTP 500",
    });
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://discord.com/api/webhooks/123/abc");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toHaveProperty("embeds");
  });

  it("retries 5xx and reports failure when attempts are exhausted", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const sleeps: number[] = [];
    const ok = await notifyDiscord(
      "https://discord.com/api/webhooks/123/abc",
      monitor,
      "resolved",
      { responseTimeMs: 1, error: null },
      {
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
  });

  it("does not retry a permanent 4xx", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 400 }));
    const sleeps: number[] = [];
    const ok = await notifyDiscord(
      "https://discord.com/api/webhooks/123/abc",
      monitor,
      "resolved",
      { responseTimeMs: 1, error: null },
      { retryDelayMs: 5, sleep: (ms) => { sleeps.push(ms); return Promise.resolve(); } },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it("returns false on network error", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const ok = await notifyDiscord(
      "https://discord.com/api/webhooks/123/abc",
      monitor,
      "opened",
      { responseTimeMs: null, error: null },
      { retryDelayMs: 1, maxAttempts: 2, sleep: () => Promise.resolve() },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("reminder payloads", () => {
  it("includes a Reminder field and down color for reminders", () => {
    const payload = incidentDiscordPayload(
      monitor,
      "reminder",
      { responseTimeMs: null, error: "HTTP 500" },
      undefined,
      { number: 1, max: 3, intervalMinutes: 15, escalated: true },
    );
    expect(payload.content).toContain("Reminder 1/3");
    const embed = (payload.embeds as Array<{ color: number; fields: Array<{ name: string; value: string }> }>)[0]!;
    expect(embed.color).toBe(DISCORD_DOWN_COLOR);
    const reminderField = embed.fields.find((f) => f.name === "Reminder");
    expect(reminderField?.value).toContain("Reminder 1 of 3");
    expect(reminderField?.value).toContain("escalated");
  });
});
