import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { escapeSlackMrkdwn, incidentSlackPayload, notifySlack } from "./notify-slack";

const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };

describe("escapeSlackMrkdwn", () => {
  it("escapes mrkdwn special characters", () => {
    expect(escapeSlackMrkdwn("a*b_c [d] (e)")).toBe("a\\*b\\_c \\[d\\] \\(e\\)");
  });
});

describe("incidentSlackPayload", () => {
  it("builds a down attachment with red color and error field", () => {
    const payload = incidentSlackPayload(monitor, "opened", { responseTimeMs: null, error: "HTTP 500" });
    const attachment = (payload.attachments as Array<{ color: string; blocks: unknown[] }>)[0]!;
    expect(attachment.color).toBe("#dc2626");
    expect(payload.text).toContain("DOWN");
    const fields = (attachment.blocks[1] as { fields: Array<{ text: string }> }).fields;
    expect(fields.some((f) => f.text.includes("HTTP 500"))).toBe(true);
  });

  it("builds an up attachment with green color and response time", () => {
    const payload = incidentSlackPayload(monitor, "resolved", { responseTimeMs: 123, error: null });
    const attachment = (payload.attachments as Array<{ color: string }>)[0]!;
    expect(attachment.color).toBe("#16a34a");
    expect(payload.text).toContain("back UP");
    expect(JSON.stringify(payload)).toContain("123 ms");
  });

  it("escapes mrkdwn in monitor name and target", () => {
    const payload = incidentSlackPayload(
      { ...monitor, name: "weird*name_" },
      "opened",
      { responseTimeMs: null, error: null },
    );
    const attachment = (payload.attachments as Array<{ blocks: Array<{ fields?: Array<{ text: string }> }> }>)[0]!;
    const section = attachment.blocks[0] as { text: { text: string } };
    expect(section.text.text).toContain("weird\\*name\\_");
  });

  it("adds an action block with the link when provided", () => {
    const payload = incidentSlackPayload(
      monitor,
      "opened",
      { responseTimeMs: null, error: "x" },
      "https://dash.example/monitors/m1",
    );
    expect(JSON.stringify(payload)).toContain("https://dash.example/monitors/m1");
  });

  it("omits the link when none is available", () => {
    const payload = incidentSlackPayload(monitor, "opened", { responseTimeMs: null, error: "x" });
    expect(JSON.stringify(payload)).not.toContain("actions");
  });

  it("renders performance incidents with a DEGRADED title and amber color", () => {
    const opened = incidentSlackPayload(monitor, "opened", {
      responseTimeMs: 1200,
      error: "Response time 1200 ms exceeded the 500 ms threshold",
      kind: "performance",
    });
    const attachment = (opened.attachments as Array<{ color: string }>)[0]!;
    expect(opened.text).toContain("DEGRADED");
    expect(attachment.color).toBe("#d97706");
    expect(JSON.stringify(opened)).toContain("1200 ms");

    const resolved = incidentSlackPayload(monitor, "resolved", {
      responseTimeMs: 80,
      error: null,
      kind: "performance",
    });
    expect(resolved.text).toContain("back to normal");
  });
});

describe("notifySlack", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the payload to the webhook URL", async () => {
    const ok = await notifySlack("https://hooks.slack.com/services/T/B/X", monitor, "opened", {
      responseTimeMs: null,
      error: "HTTP 500",
    });
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://hooks.slack.com/services/T/B/X");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toHaveProperty("attachments");
  });

  it("retries 5xx with exponential backoff and reports failure when attempts are exhausted", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const sleeps: number[] = [];
    const ok = await notifySlack(
      "https://hooks.slack.com/services/T/B/X",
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

  it("does not retry a permanent 4xx", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 400 }));
    const sleeps: number[] = [];
    const ok = await notifySlack(
      "https://hooks.slack.com/services/T/B/X",
      monitor,
      "opened",
      { responseTimeMs: null, error: null },
      { retryDelayMs: 5, sleep: (ms) => { sleeps.push(ms); return Promise.resolve(); } },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it("returns false on network error", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const ok = await notifySlack(
      "https://hooks.slack.com/services/T/B/X",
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
  it("builds a reminder attachment with reminder + escalation metadata", () => {
    const payload = incidentSlackPayload(
      monitor,
      "reminder",
      { responseTimeMs: null, error: "HTTP 500" },
      "https://dash.example/monitors/m1",
      { number: 1, max: 3, intervalMinutes: 15, escalated: true },
    );
    expect(payload.text).toContain("Reminder 1/3");
    expect(payload.text).toContain("still DOWN");
    const attachment = (payload.attachments as Array<{ color: string }>)[0]!;
    expect(attachment.color).toBe("#dc2626");
    const json = JSON.stringify(payload);
    expect(json).toContain("Reminder 1 of 3");
    expect(json).toContain("escalated");
    expect(json).toContain("HTTP 500");
  });
});
