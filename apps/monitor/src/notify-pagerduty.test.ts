import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PAGERDUTY_EVENTS_URL,
  incidentPagerDutyPayload,
  notifyPagerDuty,
  pagerDutyDedupKey,
  pagerDutyEventAction,
  sendPagerDutyTest,
  testPagerDutyPayload,
} from "./notify-pagerduty";

const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };
const routingKey = "0123456789abcdef0123456789abcdef";
const timestamp = "2026-01-01T00:00:00.000Z";

describe("PagerDuty Events API v2 payload builders", () => {
  it("maps open/degraded/reminder to trigger and resolved to resolve", () => {
    expect(pagerDutyEventAction("opened")).toBe("trigger");
    expect(pagerDutyEventAction("degraded")).toBe("trigger");
    expect(pagerDutyEventAction("reminder")).toBe("trigger");
    expect(pagerDutyEventAction("resolved")).toBe("resolve");
  });

  it("derives a stable dedup key from the monitor", () => {
    expect(pagerDutyDedupKey({ id: "m1" })).toBe("staysgreen-monitor-m1");
  });

  it("builds a trigger payload with routing key, dedup key, summary, source, severity and details", () => {
    const payload = incidentPagerDutyPayload(
      routingKey,
      monitor,
      "opened",
      { responseTimeMs: null, error: "HTTP 500" },
      "https://dash.example/monitors/m1",
      timestamp,
    );
    expect(payload.routing_key).toBe(routingKey);
    expect(payload.event_action).toBe("trigger");
    expect(payload.dedup_key).toBe("staysgreen-monitor-m1");
    expect(payload.links).toEqual([{ href: "https://dash.example/monitors/m1", text: "Open monitor" }]);
    expect(payload.payload).toMatchObject({
      summary: "example is DOWN",
      source: "https://example.com",
      severity: "critical",
      timestamp,
      component: "http",
      group: "staysgreen",
      class: "http",
      custom_details: {
        monitorId: "m1",
        monitorName: "example",
        target: "https://example.com",
        monitorType: "http",
        event: "opened",
        error: "HTTP 500",
        responseTimeMs: null,
      },
    });
  });

  it("builds a resolve payload with the same dedup key", () => {
    const opened = incidentPagerDutyPayload(routingKey, monitor, "opened", { responseTimeMs: null, error: "x" });
    const resolved = incidentPagerDutyPayload(
      routingKey,
      monitor,
      "resolved",
      { responseTimeMs: 42, error: null },
      undefined,
      timestamp,
    );
    expect(resolved.event_action).toBe("resolve");
    expect(resolved.dedup_key).toBe(opened.dedup_key);
    expect((resolved.payload as { severity: string }).severity).toBe("info");
    expect((resolved.payload as { summary: string }).summary).toBe("example is back UP");
    expect((resolved.payload as { custom_details: { responseTimeMs: number } }).custom_details.responseTimeMs).toBe(42);
    expect(resolved.links).toBeUndefined();
  });

  it("gives degraded and reminder events trigger summaries", () => {
    const degraded = incidentPagerDutyPayload(routingKey, monitor, "degraded", { responseTimeMs: 1, error: null }, undefined, timestamp);
    expect(degraded.event_action).toBe("trigger");
    expect((degraded.payload as { summary: string }).summary).toContain("DEGRADED");
    expect((degraded.payload as { severity: string }).severity).toBe("warning");
    const reminder = incidentPagerDutyPayload(routingKey, monitor, "reminder", { responseTimeMs: null, error: "x" }, undefined, timestamp);
    expect(reminder.event_action).toBe("trigger");
    expect((reminder.payload as { summary: string }).summary).toContain("Reminder");
  });

  it("maps performance incident outcomes to warning triggers and info resolves", () => {
    const opened = incidentPagerDutyPayload(
      routingKey,
      monitor,
      "opened",
      { responseTimeMs: 1200, error: "slow", kind: "performance" },
      undefined,
      timestamp,
    );
    expect(opened.event_action).toBe("trigger");
    expect((opened.payload as { summary: string; severity: string }).summary).toBe("example is DEGRADED");
    expect((opened.payload as { severity: string }).severity).toBe("warning");
    expect(
      (opened.payload as { custom_details: { kind: string } }).custom_details.kind,
    ).toBe("performance");

    const resolved = incidentPagerDutyPayload(
      routingKey,
      monitor,
      "resolved",
      { responseTimeMs: 90, error: null, kind: "performance" },
      undefined,
      timestamp,
    );
    expect(resolved.event_action).toBe("resolve");
    expect((resolved.payload as { summary: string }).summary).toBe("example is back to normal");
    expect((resolved.payload as { severity: string }).severity).toBe("info");
  });

  it("builds an info-severity test payload", () => {
    const payload = testPagerDutyPayload(routingKey, "PD ops", timestamp);
    expect(payload).toMatchObject({
      routing_key: routingKey,
      event_action: "trigger",
      dedup_key: "staysgreen-test-channel",
    });
    expect((payload.payload as { severity: string }).severity).toBe("info");
    expect(JSON.stringify(payload)).toContain("PD ops");
  });
});

describe("notifyPagerDuty / sendPagerDutyTest", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts trigger and resolve events to the Events API v2 endpoint", async () => {
    const okOpen = await notifyPagerDuty({ routingKey }, monitor, "opened", { responseTimeMs: null, error: "HTTP 500" }, {}, "https://dash/m1");
    expect(okOpen).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe(PAGERDUTY_EVENTS_URL);
    expect(url).toBe("https://events.pagerduty.com/v2/enqueue");
    expect(init.method).toBe("POST");
    const bodyOpen = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(bodyOpen.event_action).toBe("trigger");
    expect(bodyOpen.routing_key).toBe(routingKey);

    const okResolve = await notifyPagerDuty({ routingKey }, monitor, "resolved", { responseTimeMs: 9, error: null });
    expect(okResolve).toBe(true);
    const bodyResolve = JSON.parse((fetchMock.mock.calls[1]! as [string, RequestInit])[1].body as string) as Record<string, unknown>;
    expect(bodyResolve.event_action).toBe("resolve");
    expect(bodyResolve.dedup_key).toBe(bodyOpen.dedup_key);
  });

  it("sends the test event", async () => {
    const ok = await sendPagerDutyTest({ routingKey }, "PD ops");
    expect(ok).toBe(true);
    const [, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.routing_key).toBe(routingKey);
    expect(body.dedup_key).toBe("staysgreen-test-channel");
  });

  it("does not retry permanent 4xx", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 400 }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const ok = await notifyPagerDuty({ routingKey }, monitor, "opened", { responseTimeMs: null, error: "x" }, { sleep });
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("retries 5xx / 429 and returns false when exhausted", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const ok = await notifyPagerDuty({ routingKey }, monitor, "opened", { responseTimeMs: null, error: "x" }, {
      maxAttempts: 2,
      retryDelayMs: 5,
      random: () => 1,
      sleep: () => Promise.resolve(),
    });
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
