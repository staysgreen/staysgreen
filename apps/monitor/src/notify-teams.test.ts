import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TEAMS_ADAPTIVE_CARD_CONTENT_TYPE,
  TEAMS_ADAPTIVE_CARD_SCHEMA,
  incidentTeamsPayload,
  notifyTeams,
  sendTeamsTest,
  teamsAdaptiveCardPayload,
  testTeamsPayload,
} from "./notify-teams";

const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };
const webhook = "https://contoso.webhook.office.com/webhookb2/abc";

type CardPayload = {
  type: string;
  attachments: Array<{
    contentType: string;
    contentUrl: unknown;
    content: {
      $schema: string;
      type: string;
      version: string;
      body: Array<{ type: string; text?: string; facts?: Array<{ title: string; value: string }> }>;
      actions?: Array<{ type: string; title: string; url: string }>;
    };
  }>;
};

describe("Teams Adaptive Card payloads", () => {
  it("wraps an Adaptive Card in a message attachment envelope", () => {
    const payload = teamsAdaptiveCardPayload("Hello", [{ title: "A", value: "B" }]);
    const typed = payload as CardPayload;
    expect(typed.type).toBe("message");
    expect(typed.attachments[0]!.contentType).toBe(TEAMS_ADAPTIVE_CARD_CONTENT_TYPE);
    expect(typed.attachments[0]!.content.$schema).toBe(TEAMS_ADAPTIVE_CARD_SCHEMA);
    expect(typed.attachments[0]!.content.type).toBe("AdaptiveCard");
    expect(typed.attachments[0]!.content.body[0]!.text).toBe("Hello");
    expect(typed.attachments[0]!.content.body[1]!.facts).toEqual([{ title: "A", value: "B", wrap: true }]);
    expect(typed.attachments[0]!.content.actions).toBeUndefined();
  });

  it("adds an Open monitor action when a link is provided", () => {
    const typed = incidentTeamsPayload(
      monitor,
      "opened",
      { responseTimeMs: null, error: "HTTP 500" },
      "https://dash.example/monitors/m1",
    ) as CardPayload;
    expect(typed.attachments[0]!.content.actions).toEqual([
      { type: "Action.OpenUrl", title: "Open monitor", url: "https://dash.example/monitors/m1" },
    ]);
  });

  it("builds down and recovery cards with facts", () => {
    const down = incidentTeamsPayload(monitor, "opened", { responseTimeMs: null, error: "HTTP 500" }) as CardPayload;
    const downJson = JSON.stringify(down);
    expect(downJson).toContain("example is DOWN");
    expect(downJson).toContain("HTTP 500");
    expect(downJson).toContain("https://example.com (http)");

    const up = incidentTeamsPayload(monitor, "resolved", { responseTimeMs: 123, error: null }) as CardPayload;
    const upJson = JSON.stringify(up);
    expect(upJson).toContain("example is back UP");
    expect(upJson).toContain("123 ms");
    expect(upJson).toContain("Recovered");
  });

  it("builds a test card naming the channel", () => {
    const payload = testTeamsPayload("Teams ops") as CardPayload;
    const json = JSON.stringify(payload);
    expect(json).toContain("Teams ops");
    expect(json).toContain("is working");
  });

  it("renders DEGRADED / recovered adaptive cards for performance incidents", () => {
    const opened = incidentTeamsPayload(monitor, "opened", {
      responseTimeMs: 1200,
      error: "slow",
      kind: "performance",
    });
    const openedJson = JSON.stringify(opened);
    expect(openedJson).toContain("DEGRADED");
    expect(openedJson).toContain("Issue");
    expect(openedJson).toContain("1200 ms");
    expect(openedJson).toContain("Degraded");

    const resolved = incidentTeamsPayload(monitor, "resolved", {
      responseTimeMs: 90,
      error: null,
      kind: "performance",
    });
    expect(JSON.stringify(resolved)).toContain("back to normal");
  });
});

describe("notifyTeams / sendTeamsTest", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the Adaptive Card JSON to the webhook URL", async () => {
    const ok = await notifyTeams(webhook, monitor, "opened", { responseTimeMs: null, error: "HTTP 500" });
    expect(ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe(webhook);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.type).toBe("message");
    expect(Array.isArray(body.attachments)).toBe(true);
  });

  it("sends the test card", async () => {
    const ok = await sendTeamsTest(webhook, "Teams ops");
    expect(ok).toBe(true);
    const [, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(init.body).toContain("Teams ops");
  });

  it("does not retry permanent 4xx", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 400 }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const ok = await notifyTeams(webhook, monitor, "resolved", { responseTimeMs: 1, error: null }, { sleep });
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("retries 5xx and returns false after exhausting attempts", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const ok = await notifyTeams(webhook, monitor, "opened", { responseTimeMs: null, error: "x" }, {
      maxAttempts: 2,
      retryDelayMs: 5,
      random: () => 1,
      sleep: () => Promise.resolve(),
    });
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
