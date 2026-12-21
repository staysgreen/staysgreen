import { describe, expect, it } from "vitest";
import type { Monitor } from "@staysgreen/db";
import { allowedSilenceSeconds, effectiveGraceSeconds, pushExpiryOutcome } from "./push";

function makePushMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    userId: null,
    workspaceId: "44444444-4444-4444-4444-444444444444",
    name: "nightly-cron",
    type: "push",
    target: "push",
    port: null,
    intervalSeconds: 60,
    timeoutSeconds: 30,
    status: "up",
    failureThreshold: 1,
    consecutiveFailures: 0,
    responseTimeThresholdMs: null,
    responseTimeThresholdConsecutive: 3,
    consecutiveSlow: 0,
    minFailedRegions: 1,
    notifyEmail: null,
    slackWebhookUrl: null,
    telegramChatId: null,
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
    keyword: null,
    invertKeyword: false,
    pushToken: "22222222-2222-2222-2222-222222222222",
    lastPushedAt: null,
    graceSeconds: null,
    cronExpression: null,
    cronTimezone: null,
    maxRunSeconds: null,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastDurationMs: null,
    dnsRecordType: null,
    dnsExpectedValue: null,
    domainExpiresAt: null,
    grpcService: null,
    grpcTls: false,
    whoisServer: null,
    smtpStartTls: false,
    httpMethod: null,
    httpHeaders: null,
    httpBody: null,
    httpExpectedStatus: null,
    httpAssertions: null,
    snoozedUntil: null,
    snoozedAt: null,
    snoozedBy: null,
    snoozeReason: null,
    alertReminderMinutes: null,
    maxReminders: 3,
    escalationChannelId: null,
    lastCheckedAt: null,
    createdAt: new Date("2026-06-01T00:00:00Z"),
    ...overrides,
  };
}

describe("effectiveGraceSeconds / allowedSilenceSeconds", () => {
  it("defaults the grace to the interval (total tolerated silence = 2 × interval)", () => {
    const m = makePushMonitor({ intervalSeconds: 60, graceSeconds: null });
    expect(effectiveGraceSeconds(m)).toBe(60);
    expect(allowedSilenceSeconds(m)).toBe(120);
  });

  it("honors a per-monitor grace period", () => {
    const m = makePushMonitor({ intervalSeconds: 60, graceSeconds: 300 });
    expect(allowedSilenceSeconds(m)).toBe(360);
  });

  it("supports a zero grace (interval-only tolerance)", () => {
    const m = makePushMonitor({ intervalSeconds: 300, graceSeconds: 0 });
    expect(allowedSilenceSeconds(m)).toBe(300);
  });
});

describe("pushExpiryOutcome (injected fake clock)", () => {
  const now = new Date("2026-06-01T01:00:00Z");

  it("returns ok while the heartbeat is fresh", () => {
    const m = makePushMonitor({ lastPushedAt: new Date("2026-06-01T00:59:00Z") });
    const outcome = pushExpiryOutcome(m, now);
    expect(outcome.ok).toBe(true);
    expect(outcome.responseTimeMs).toBeNull();
    expect(outcome.message).toContain("heartbeat");
  });

  it("measures a never-pushed monitor from its creation", () => {
    // created 00:30, now 01:00 → 1800s stale > 120s allowed → late
    const m = makePushMonitor({ createdAt: new Date("2026-06-01T00:30:00Z"), lastPushedAt: null });
    const outcome = pushExpiryOutcome(m, now);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("no heartbeat received for 1800s");
  });

  it("returns ok for a young never-pushed monitor (within the grace window)", () => {
    const m = makePushMonitor({ createdAt: new Date("2026-06-01T00:59:30Z"), lastPushedAt: null });
    expect(pushExpiryOutcome(m, now).ok).toBe(true);
  });

  it("flags late past interval + default grace (2 × interval)", () => {
    const m = makePushMonitor({ lastPushedAt: new Date("2026-06-01T00:57:00Z") }); // 180s ago
    const outcome = pushExpiryOutcome(m, now);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("no heartbeat received for 180s (expected within 120s)");
  });

  it("is not late exactly at the allowed silence boundary (> allowed is required)", () => {
    const m = makePushMonitor({ lastPushedAt: new Date("2026-06-01T00:58:00Z") }); // exactly 120s
    expect(pushExpiryOutcome(m, now).ok).toBe(true);
  });

  it("honors a custom grace period", () => {
    const m = makePushMonitor({ graceSeconds: 300, lastPushedAt: new Date("2026-06-01T00:55:30Z") });
    // 270s stale < 360s allowed → ok
    expect(pushExpiryOutcome(m, now).ok).toBe(true);
    const late = makePushMonitor({ graceSeconds: 300, lastPushedAt: new Date("2026-06-01T00:53:30Z") });
    // 390s stale > 360s allowed → late
    expect(pushExpiryOutcome(late, now).ok).toBe(false);
  });

  it("defaults `now` to the real clock when omitted", () => {
    const m = makePushMonitor({ lastPushedAt: new Date(Date.now() - 1000) });
    expect(pushExpiryOutcome(m).ok).toBe(true);
  });
});

describe("pushExpiryOutcome — cron schedule and start/finish", () => {
  it("waits before the first expected run and only fails after grace when missed", () => {
    const m = makePushMonitor({
      cronExpression: "0 2 * * *",
      cronTimezone: "UTC",
      createdAt: new Date("2026-06-01T10:00:00Z"),
      graceSeconds: 300,
    });
    expect(pushExpiryOutcome(m, new Date("2026-06-02T01:00:00Z")).ok).toBe(true);
    expect(pushExpiryOutcome(m, new Date("2026-06-02T02:04:00Z")).ok).toBe(true);
    const missed = pushExpiryOutcome(m, new Date("2026-06-02T02:06:00Z"));
    expect(missed.ok).toBe(false);
    expect(missed.error).toContain("missed scheduled run at 2026-06-02T02:00:00.000Z");
  });

  it("is healthy while a started run is in progress, then fails past maxRunSeconds", () => {
    const m = makePushMonitor({
      lastStartedAt: new Date("2026-06-01T02:00:00Z"),
      lastFinishedAt: new Date("2026-06-01T01:59:00Z"),
      lastPushedAt: new Date("2026-06-01T01:59:00Z"),
      maxRunSeconds: 300,
    });
    const running = pushExpiryOutcome(m, new Date("2026-06-01T02:04:00Z"));
    expect(running.ok).toBe(true);
    expect(running.message).toContain("in progress");
    const timeout = pushExpiryOutcome(m, new Date("2026-06-01T02:06:00Z"));
    expect(timeout.ok).toBe(false);
    expect(timeout.error).toContain("has not finished after 360s (max 300s)");
  });

  it("fails a scheduled run whose finish never arrives", () => {
    const m = makePushMonitor({
      cronExpression: "0 2 * * *",
      cronTimezone: "UTC",
      createdAt: new Date("2026-05-01T00:00:00Z"),
      graceSeconds: 60,
      maxRunSeconds: 600,
      lastStartedAt: new Date("2026-06-02T02:00:00Z"),
      lastFinishedAt: new Date("2026-06-01T02:00:10Z"),
      lastPushedAt: new Date("2026-06-01T02:00:10Z"),
    });
    // Still running within max run even past schedule grace.
    expect(pushExpiryOutcome(m, new Date("2026-06-02T02:05:00Z")).ok).toBe(true);
    const timeout = pushExpiryOutcome(m, new Date("2026-06-02T02:10:01Z"));
    expect(timeout.ok).toBe(false);
    expect(timeout.error).toContain("has not finished after");
  });
});
