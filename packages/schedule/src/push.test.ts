import { describe, expect, it } from "vitest";
import {
  allowedSilenceSeconds,
  applyPushEvent,
  effectiveGraceSeconds,
  effectiveMaxRunSeconds,
  evaluatePushMonitor,
  formatRunDuration,
  isPushRunning,
  normalizePushEvent,
  pushEventUrl,
  pushEventUrls,
  type PushMonitorInput,
} from "./index";

function monitor(overrides: Partial<PushMonitorInput> = {}): PushMonitorInput {
  return {
    status: "up",
    intervalSeconds: 60,
    graceSeconds: null,
    cronExpression: null,
    cronTimezone: null,
    maxRunSeconds: null,
    lastPushedAt: null,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastDurationMs: null,
    consecutiveFailures: 0,
    createdAt: new Date("2026-06-01T00:00:00Z"),
    ...overrides,
  };
}

describe("grace and max run durations", () => {
  it("defaults grace to the interval (total tolerated silence = 2 × interval)", () => {
    const m = monitor({ intervalSeconds: 60, graceSeconds: null });
    expect(effectiveGraceSeconds(m)).toBe(60);
    expect(allowedSilenceSeconds(m)).toBe(120);
  });

  it("honors custom grace including zero", () => {
    expect(allowedSilenceSeconds(monitor({ intervalSeconds: 60, graceSeconds: 300 }))).toBe(360);
    expect(allowedSilenceSeconds(monitor({ intervalSeconds: 300, graceSeconds: 0 }))).toBe(300);
  });

  it("defaults max run duration to interval + grace and honors an override", () => {
    expect(effectiveMaxRunSeconds(monitor({ intervalSeconds: 60 }))).toBe(120);
    expect(effectiveMaxRunSeconds(monitor({ cronExpression: "0 2 * * *", graceSeconds: 300 }))).toBe(360);
    expect(effectiveMaxRunSeconds(monitor({ intervalSeconds: 60, maxRunSeconds: 900 }))).toBe(900);
  });
});

describe("start/finish lifecycle state", () => {
  const t = (iso: string) => new Date(iso);

  it("treats a start newer than the last finish as running", () => {
    expect(isPushRunning(monitor())).toBe(false);
    expect(
      isPushRunning(
        monitor({ lastStartedAt: t("2026-06-01T01:00:00Z"), lastFinishedAt: null }),
      ),
    ).toBe(true);
    expect(
      isPushRunning(
        monitor({
          lastStartedAt: t("2026-06-01T01:00:00Z"),
          lastFinishedAt: t("2026-06-01T00:59:00Z"),
        }),
      ),
    ).toBe(true);
    expect(
      isPushRunning(
        monitor({
          lastStartedAt: t("2026-06-01T01:00:00Z"),
          lastFinishedAt: t("2026-06-01T01:01:00Z"),
        }),
      ),
    ).toBe(false);
  });

  it("accepts string timestamps (dashboard API JSON)", () => {
    expect(
      isPushRunning(monitor({ lastStartedAt: "2026-06-01T01:00:00Z", lastFinishedAt: null })),
    ).toBe(true);
    expect(isPushRunning(monitor({ lastStartedAt: "not-a-date" }))).toBe(false);
  });

  it("start stamps lastStartedAt without touching success timestamps", () => {
    const now = t("2026-06-01T02:00:00Z");
    const m = monitor({ lastPushedAt: t("2026-06-01T01:00:00Z"), lastFinishedAt: t("2026-06-01T01:00:00Z") });
    expect(applyPushEvent(m, "start", now)).toEqual({ lastStartedAt: now });
  });

  it("finish (and legacy ping) stamps pushed/finished and records duration when running", () => {
    const now = t("2026-06-01T02:00:15Z");
    const running = monitor({
      lastStartedAt: t("2026-06-01T02:00:00Z"),
      lastFinishedAt: t("2026-06-01T01:00:00Z"),
      lastPushedAt: t("2026-06-01T01:00:00Z"),
    });
    expect(applyPushEvent(running, "finish", now)).toEqual({
      lastPushedAt: now,
      lastFinishedAt: now,
      lastDurationMs: 15_000,
    });
  });

  it("legacy ping without a pending start does not invent a duration", () => {
    const now = t("2026-06-01T02:00:00Z");
    expect(applyPushEvent(monitor(), "finish", now)).toEqual({
      lastPushedAt: now,
      lastFinishedAt: now,
    });
  });

  it("normalizes optional event values", () => {
    expect(normalizePushEvent(undefined)).toEqual({ ok: true, event: "finish" });
    expect(normalizePushEvent("")).toEqual({ ok: true, event: "finish" });
    expect(normalizePushEvent("START")).toEqual({ ok: true, event: "start" });
    expect(normalizePushEvent("finish")).toEqual({ ok: true, event: "finish" });
    expect(normalizePushEvent("bogus").ok).toBe(false);
    expect(normalizePushEvent(42).ok).toBe(false);
  });

  it("builds start/finish event URLs preserving existing query params", () => {
    const base = "http://localhost:4108/v1/push/token-123";
    expect(pushEventUrl(base, "start")).toBe(`${base}?event=start`);
    expect(pushEventUrls(base)).toEqual({
      start: `${base}?event=start`,
      finish: `${base}?event=finish`,
    });
    expect(pushEventUrl(`${base}?msg=hello`, "finish")).toBe(`${base}?msg=hello&event=finish`);
  });
});

describe("evaluatePushMonitor — interval mode (backwards compatible)", () => {
  const now = new Date("2026-06-01T01:00:00Z");

  it("returns ok while the heartbeat is fresh", () => {
    const result = evaluatePushMonitor(
      monitor({ lastPushedAt: new Date("2026-06-01T00:59:00Z") }),
      now,
    );
    expect(result.ok).toBe(true);
    expect(result.reason).toBe("fresh");
    expect(result.detail).toBe("heartbeat received");
  });

  it("measures a never-pushed monitor from creation", () => {
    const result = evaluatePushMonitor(
      monitor({ createdAt: new Date("2026-06-01T00:30:00Z") }),
      now,
    );
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("no heartbeat received for 1800s");
  });

  it("does not alert a young never-pushed monitor", () => {
    expect(
      evaluatePushMonitor(monitor({ createdAt: new Date("2026-06-01T00:59:30Z") }), now).ok,
    ).toBe(true);
  });

  it("flags late past interval + default grace and respects the exact boundary", () => {
    const late = evaluatePushMonitor(
      monitor({ lastPushedAt: new Date("2026-06-01T00:57:00Z") }),
      now,
    );
    expect(late.ok).toBe(false);
    expect(late.detail).toBe("no heartbeat received for 180s (expected within 120s)");

    expect(
      evaluatePushMonitor(monitor({ lastPushedAt: new Date("2026-06-01T00:58:00Z") }), now).ok,
    ).toBe(true);
  });

  it("honors a custom grace period", () => {
    expect(
      evaluatePushMonitor(
        monitor({ graceSeconds: 300, lastPushedAt: new Date("2026-06-01T00:55:30Z") }),
        now,
      ).ok,
    ).toBe(true);
    expect(
      evaluatePushMonitor(
        monitor({ graceSeconds: 300, lastPushedAt: new Date("2026-06-01T00:53:30Z") }),
        now,
      ).ok,
    ).toBe(false);
  });
});

describe("evaluatePushMonitor — cron schedule expectations", () => {
  // Daily at 02:00 UTC, monitor created 2026-06-01 10:00 UTC.
  const daily = {
    cronExpression: "0 2 * * *",
    cronTimezone: "UTC",
    createdAt: new Date("2026-06-01T10:00:00Z"),
    graceSeconds: 300,
  };

  it("does not alert before the first expected run after creation", () => {
    const before = evaluatePushMonitor(monitor(daily), new Date("2026-06-02T01:00:00Z"));
    expect(before.ok).toBe(true);
    expect(before.reason).toBe("waiting_first_run");
    expect(before.nextExpectedAt?.toISOString()).toBe("2026-06-02T02:00:00.000Z");
  });

  it("is ok outside the schedule when the last expected run was satisfied", () => {
    const result = evaluatePushMonitor(
      monitor({ ...daily, lastPushedAt: new Date("2026-06-02T02:00:05Z") }),
      new Date("2026-06-02T15:00:00Z"),
    );
    expect(result.ok).toBe(true);
    expect(result.reason).toBe("scheduled");
    expect(result.expectedAt?.toISOString()).toBe("2026-06-02T02:00:00.000Z");
    expect(result.nextExpectedAt?.toISOString()).toBe("2026-06-03T02:00:00.000Z");
  });

  it("waits within the grace window after an expected run, then fails", () => {
    // Expected 02:00, grace 300s → deadline 02:05.
    const inGrace = evaluatePushMonitor(monitor(daily), new Date("2026-06-02T02:04:59Z"));
    expect(inGrace.ok).toBe(true);
    expect(inGrace.reason).toBe("waiting_run");
    expect(inGrace.expectedAt?.toISOString()).toBe("2026-06-02T02:00:00.000Z");

    const atBoundary = evaluatePushMonitor(monitor(daily), new Date("2026-06-02T02:05:00Z"));
    expect(atBoundary.ok).toBe(true);

    const missed = evaluatePushMonitor(monitor(daily), new Date("2026-06-02T02:05:01Z"));
    expect(missed.ok).toBe(false);
    expect(missed.reason).toBe("missed_run");
    expect(missed.detail).toContain("missed scheduled run at 2026-06-02T02:00:00.000Z");
    expect(missed.detail).toContain("grace 300s");
  });

  it("a heartbeat slightly before the expected run does not satisfy it", () => {
    const result = evaluatePushMonitor(
      monitor({ ...daily, lastPushedAt: new Date("2026-06-02T01:59:59Z") }),
      new Date("2026-06-02T02:06:00Z"),
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missed_run");
  });

  it("a heartbeat after the expected run satisfies it immediately", () => {
    const result = evaluatePushMonitor(
      monitor({ ...daily, lastPushedAt: new Date("2026-06-02T02:03:00Z") }),
      new Date("2026-06-02T02:03:01Z"),
    );
    expect(result.ok).toBe(true);
    expect(result.reason).toBe("scheduled");
  });

  it("stays failed once missed, even inside the next run's grace window", () => {
    const down = monitor({
      ...daily,
      status: "down",
      consecutiveFailures: 1,
      lastPushedAt: new Date("2026-06-01T02:00:05Z"),
    });
    // Next expected run 2026-06-03 02:00; within grace at 02:01 — still failed.
    const result = evaluatePushMonitor(down, new Date("2026-06-03T02:01:00Z"));
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missed_run");
    expect(result.detail).toContain("has not reported yet");
    // ...and still failed after grace.
    expect(evaluatePushMonitor(down, new Date("2026-06-03T02:06:00Z")).ok).toBe(false);
  });

  it("applies the schedule timezone across DST", () => {
    // 02:00 Europe/Berlin daily; on 2026-03-29 the 02:00 run does not exist and
    // cron-parser runs it at 03:00 CEST (01:00 UTC).
    const scheduled = monitor({
      cronExpression: "0 2 * * *",
      cronTimezone: "Europe/Berlin",
      createdAt: new Date("2026-03-27T00:00:00Z"),
      graceSeconds: 60,
      lastPushedAt: new Date("2026-03-28T01:00:05Z"),
    });
    const beforeRun = evaluatePushMonitor(scheduled, new Date("2026-03-29T00:59:00Z"));
    expect(beforeRun.ok).toBe(true);
    expect(beforeRun.reason).toBe("scheduled"); // still satisfied by yesterday's run until 01:00Z
    const missed = evaluatePushMonitor(scheduled, new Date("2026-03-29T01:02:00Z"));
    expect(missed.ok).toBe(false);
    expect(missed.expectedAt?.toISOString()).toBe("2026-03-29T01:00:00.000Z");

    const satisfied = evaluatePushMonitor(
      monitor({ ...scheduled, lastPushedAt: new Date("2026-03-29T01:00:30Z") }),
      new Date("2026-03-29T01:01:00Z"),
    );
    expect(satisfied.ok).toBe(true);
  });

  it("uses the default grace (interval) when graceSeconds is null", () => {
    const m = monitor({
      cronExpression: "0 * * * *",
      intervalSeconds: 120,
      graceSeconds: null,
      createdAt: new Date("2026-06-01T00:00:00Z"),
    });
    // expected 01:00, grace 120s → deadline 01:02
    expect(evaluatePushMonitor(m, new Date("2026-06-01T01:01:59Z")).ok).toBe(true);
    const missed = evaluatePushMonitor(m, new Date("2026-06-01T01:02:01Z"));
    expect(missed.ok).toBe(false);
    expect(missed.graceSeconds).toBe(120);
  });

  it("falls back to interval semantics when a stored schedule is invalid", () => {
    const m = monitor({
      cronExpression: "not a cron",
      cronTimezone: "UTC",
      lastPushedAt: new Date("2026-06-01T00:59:00Z"),
    });
    expect(evaluatePushMonitor(m, new Date("2026-06-01T01:00:00Z")).reason).toBe("fresh");
  });
});

describe("evaluatePushMonitor — start/finish running state", () => {
  const started = new Date("2026-06-01T02:00:00Z");

  it("is healthy while a run is in progress within maxRunSeconds", () => {
    const m = monitor({
      lastStartedAt: started,
      lastFinishedAt: new Date("2026-06-01T01:59:00Z"),
      lastPushedAt: new Date("2026-06-01T01:59:00Z"),
      maxRunSeconds: 300,
    });
    const result = evaluatePushMonitor(m, new Date("2026-06-01T02:04:00Z"));
    expect(result.ok).toBe(true);
    expect(result.reason).toBe("running");
    expect(result.running).toBe(true);
    expect(result.detail).toContain("240s");
  });

  it("fails a running job after maxRunSeconds without finish", () => {
    const m = monitor({ lastStartedAt: started, maxRunSeconds: 300 });
    const stillOk = evaluatePushMonitor(m, new Date("2026-06-01T02:05:00Z"));
    expect(stillOk.ok).toBe(true);
    const failed = evaluatePushMonitor(m, new Date("2026-06-01T02:05:01Z"));
    expect(failed.ok).toBe(false);
    expect(failed.reason).toBe("run_timeout");
    expect(failed.detail).toContain("has not finished after 301s (max 300s)");
  });

  it("defaults maxRunSeconds to interval + grace", () => {
    const m = monitor({ intervalSeconds: 60, graceSeconds: 30, lastStartedAt: started });
    expect(evaluatePushMonitor(m, new Date("2026-06-01T02:01:30Z")).ok).toBe(true);
    expect(evaluatePushMonitor(m, new Date("2026-06-01T02:01:31Z")).reason).toBe("run_timeout");
  });

  it("does not resolve an already-down monitor on a start event", () => {
    const m = monitor({
      status: "down",
      consecutiveFailures: 2,
      lastStartedAt: started,
      maxRunSeconds: 300,
    });
    const result = evaluatePushMonitor(m, new Date("2026-06-01T02:01:00Z"));
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("running");
  });

  it("a finish event satisfies the schedule and ends the running state", () => {
    const finished = new Date("2026-06-01T02:03:00Z");
    const m = monitor({
      cronExpression: "0 2 * * *",
      cronTimezone: "UTC",
      createdAt: new Date("2026-05-01T00:00:00Z"),
      lastStartedAt: started,
      lastFinishedAt: new Date("2026-05-31T02:03:00Z"),
      lastPushedAt: new Date("2026-05-31T02:03:00Z"),
      maxRunSeconds: 600,
    });
    const running = evaluatePushMonitor(m, new Date("2026-06-01T02:02:00Z"));
    expect(running.ok).toBe(true);
    expect(running.reason).toBe("running");

    // Applying finish yields fresh timestamps, then evaluation is satisfied.
    const patch = applyPushEvent(m, "finish", finished);
    const done = monitor({
      ...m,
      status: "down",
      consecutiveFailures: 1,
      lastStartedAt: m.lastStartedAt,
      lastFinishedAt: patch.lastFinishedAt,
      lastPushedAt: patch.lastPushedAt,
      lastDurationMs: patch.lastDurationMs,
    });
    expect(patch.lastDurationMs).toBe(180_000);
    expect(isPushRunning(done)).toBe(false);
    const after = evaluatePushMonitor(done, new Date("2026-06-01T02:03:01Z"));
    expect(after.ok).toBe(true);
    expect(after.reason).toBe("scheduled");
    expect(formatRunDuration(done.lastDurationMs)).toBe("3m");
  });

  it("does not report a scheduled miss while a run is still within maxRunSeconds", () => {
    // Started at 02:00, grace is only 60s (deadline 02:01), but the run may
    // legitimately take up to 10 minutes.
    const m = monitor({
      cronExpression: "0 2 * * *",
      cronTimezone: "UTC",
      createdAt: new Date("2026-05-01T00:00:00Z"),
      graceSeconds: 60,
      maxRunSeconds: 600,
      lastStartedAt: started,
      lastPushedAt: new Date("2026-05-31T02:00:05Z"),
      lastFinishedAt: new Date("2026-05-31T02:00:05Z"),
    });
    const result = evaluatePushMonitor(m, new Date("2026-06-01T02:05:00Z"));
    expect(result.ok).toBe(true);
    expect(result.reason).toBe("running");
  });
});
