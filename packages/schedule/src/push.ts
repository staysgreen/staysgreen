import {
  DEFAULT_CRON_TIMEZONE,
  nextCronRun,
  previousCronRun,
  validateCronExpression,
  validateTimeZone,
} from "./cron";

/**
 * Pure push (heartbeat) schedule + start/finish state machine.
 *
 * Kept independent of the Drizzle Monitor row so the worker, API repository
 * and dashboard can all share the exact same semantics.
 */
export type PushEvent = "start" | "finish";

export type TimestampLike = Date | string | null | undefined;

export interface PushMonitorInput {
  status?: string | null;
  intervalSeconds: number;
  graceSeconds?: number | null;
  cronExpression?: string | null;
  cronTimezone?: string | null;
  maxRunSeconds?: number | null;
  lastPushedAt?: TimestampLike;
  lastStartedAt?: TimestampLike;
  lastFinishedAt?: TimestampLike;
  lastDurationMs?: number | null;
  consecutiveFailures?: number | null;
  createdAt: TimestampLike;
}

export interface PushEventPatch {
  lastStartedAt?: Date;
  lastFinishedAt?: Date;
  lastPushedAt?: Date;
  lastDurationMs?: number;
}

export type PushEvaluationReason =
  | "fresh"
  | "running"
  | "run_timeout"
  | "waiting_first_run"
  | "waiting_run"
  | "scheduled"
  | "missed_run"
  | "late";

export interface PushEvaluation {
  ok: boolean;
  reason: PushEvaluationReason;
  /** Human-readable outcome used as check message/error. */
  detail: string;
  running: boolean;
  graceSeconds: number;
  maxRunSeconds: number;
  expectedAt: Date | null;
  nextExpectedAt: Date | null;
}

/** Parse a Date or ISO timestamp into a valid Date (null when absent/invalid). */
export function toDate(value: TimestampLike): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Seconds of tolerated silence beyond the interval (or scheduled run) time. */
export function effectiveGraceSeconds(
  monitor: Pick<PushMonitorInput, "intervalSeconds" | "graceSeconds">,
): number {
  return monitor.graceSeconds ?? monitor.intervalSeconds;
}

/** Total seconds a non-scheduled push monitor may stay silent before late. */
export function allowedSilenceSeconds(
  monitor: Pick<PushMonitorInput, "intervalSeconds" | "graceSeconds">,
): number {
  return monitor.intervalSeconds + effectiveGraceSeconds(monitor);
}

/**
 * How long a started run may remain unfinished before the worker flags it.
 * Null defaults to the monitor's full tolerated silence window
 * (`intervalSeconds + graceSeconds`).
 */
export function effectiveMaxRunSeconds(
  monitor: Pick<PushMonitorInput, "intervalSeconds" | "graceSeconds" | "maxRunSeconds">,
): number {
  return monitor.maxRunSeconds != null && monitor.maxRunSeconds > 0
    ? monitor.maxRunSeconds
    : allowedSilenceSeconds(monitor);
}

/** A run is in progress when a start is newer than the latest finish. */
export function isPushRunning(monitor: Pick<PushMonitorInput, "lastStartedAt" | "lastFinishedAt">): boolean {
  const started = toDate(monitor.lastStartedAt);
  if (!started) return false;
  const finished = toDate(monitor.lastFinishedAt);
  return !finished || started.getTime() > finished.getTime();
}

/** Latest successful completion/heartbeat (legacy pings and finishes count). */
export function lastPushSuccessAt(
  monitor: Pick<PushMonitorInput, "lastPushedAt" | "lastFinishedAt">,
): Date | null {
  const pushed = toDate(monitor.lastPushedAt);
  const finished = toDate(monitor.lastFinishedAt);
  if (!pushed) return finished;
  if (!finished) return pushed;
  return pushed.getTime() >= finished.getTime() ? pushed : finished;
}

/**
 * Normalize an optional query/body `event` value.
 * Missing/empty means legacy single-ping behavior (treated as finish).
 */
export function normalizePushEvent(
  raw: unknown,
): { ok: true; event: PushEvent } | { ok: false; error: string } {
  if (raw == null || raw === "") return { ok: true, event: "finish" };
  if (typeof raw !== "string") {
    return { ok: false, error: 'event must be "start" or "finish"' };
  }
  const value = raw.trim().toLowerCase();
  if (value === "start" || value === "finish") {
    return { ok: true, event: value };
  }
  return { ok: false, error: 'event must be "start" or "finish"' };
}

/**
 * Compute the monitor column patch for an accepted heartbeat event:
 * - start: stamp last_started_at only (does not satisfy schedule expectations
 *   until the run finishes, and never clears the previous finish timestamp);
 * - finish (also the default legacy ping): stamp last_pushed_at + last_finished_at;
 *   when a start was pending, also persist the run duration.
 */
export function applyPushEvent(
  monitor: Pick<PushMonitorInput, "lastStartedAt" | "lastFinishedAt" | "lastPushedAt">,
  event: PushEvent,
  now: Date = new Date(),
): PushEventPatch {
  if (event === "start") {
    return { lastStartedAt: now };
  }
  const patch: PushEventPatch = { lastPushedAt: now, lastFinishedAt: now };
  const started = toDate(monitor.lastStartedAt);
  if (started && isPushRunning(monitor)) {
    patch.lastDurationMs = Math.max(0, now.getTime() - started.getTime());
  }
  return patch;
}

/**
 * Evaluate a push monitor at `now` (pure, injected clock):
 *
 * 1. Running run (start newer than finish):
 *    - past maxRunSeconds -> failed ("run has not finished");
 *    - otherwise healthy (ok), unless the monitor is already down / has
 *      consecutive failures — then it stays failed until a finish arrives so
 *      an open incident is never closed by a mere start event.
 * 2. Cron schedule:
 *    - before the first scheduled run at/after creation -> ok (waiting);
 *    - latest scheduled run satisfied by a push/finish at/after it -> ok;
 *    - within the grace window after the latest expected run -> ok for a
 *      healthy monitor, failed for one already down/failing;
 *    - after expected run + grace -> failed ("missed scheduled run").
 * 3. No schedule: backwards-compatible interval + grace silence rule.
 */
export function evaluatePushMonitor(
  monitor: PushMonitorInput,
  now: Date = new Date(),
): PushEvaluation {
  const nowMs = now.getTime();
  const graceSeconds = effectiveGraceSeconds(monitor);
  const maxRunSeconds = effectiveMaxRunSeconds(monitor);
  const running = isPushRunning(monitor);
  const base = {
    running,
    graceSeconds,
    maxRunSeconds,
    expectedAt: null as Date | null,
    nextExpectedAt: null as Date | null,
  };

  if (running) {
    const startedAt = toDate(monitor.lastStartedAt)!;
    const elapsedMs = Math.max(0, nowMs - startedAt.getTime());
    const elapsedSec = Math.round(elapsedMs / 1000);
    if (elapsedMs > maxRunSeconds * 1000) {
      return {
        ...base,
        ok: false,
        reason: "run_timeout",
        detail: `run started at ${startedAt.toISOString()} has not finished after ${elapsedSec}s (max ${maxRunSeconds}s)`,
      };
    }
    const unhealthy = monitor.status === "down" || (monitor.consecutiveFailures ?? 0) > 0;
    if (unhealthy) {
      return {
        ...base,
        ok: false,
        reason: "running",
        detail: `run started at ${startedAt.toISOString()} is in progress (${elapsedSec}s; waiting for finish)`,
      };
    }
    return {
      ...base,
      ok: true,
      reason: "running",
      detail: `run started at ${startedAt.toISOString()} is in progress (${elapsedSec}s)`,
    };
  }

  const cron = monitor.cronExpression?.trim();
  if (cron) {
    const tz = monitor.cronTimezone?.trim() || DEFAULT_CRON_TIMEZONE;
    const scheduleValid = validateCronExpression(cron).ok && validateTimeZone(tz).ok;
    if (scheduleValid) {
      const latest = previousCronRun(cron, tz, now);
      if (latest) {
        const nextExpectedAt = nextCronRun(cron, tz, now);
        const createdAt = toDate(monitor.createdAt);
        if (!createdAt || latest.getTime() < createdAt.getTime()) {
          return {
            ...base,
            ok: true,
            reason: "waiting_first_run",
            detail: `waiting for first scheduled run${nextExpectedAt ? ` at ${nextExpectedAt.toISOString()}` : ""}`,
            nextExpectedAt,
          };
        }
        const successAt = lastPushSuccessAt(monitor);
        if (successAt && successAt.getTime() >= latest.getTime()) {
          return {
            ...base,
            ok: true,
            reason: "scheduled",
            detail: `heartbeat received for scheduled run at ${latest.toISOString()}`,
            expectedAt: latest,
            nextExpectedAt,
          };
        }
        const deadline = new Date(latest.getTime() + graceSeconds * 1000);
        if (nowMs > deadline.getTime()) {
          return {
            ...base,
            ok: false,
            reason: "missed_run",
            detail: `missed scheduled run at ${latest.toISOString()} (grace ${graceSeconds}s)`,
            expectedAt: latest,
            nextExpectedAt,
          };
        }
        const unhealthy = monitor.status === "down" || (monitor.consecutiveFailures ?? 0) > 0;
        if (unhealthy) {
          return {
            ...base,
            ok: false,
            reason: "missed_run",
            detail: `scheduled run at ${latest.toISOString()} has not reported yet (grace until ${deadline.toISOString()})`,
            expectedAt: latest,
            nextExpectedAt,
          };
        }
        return {
          ...base,
          ok: true,
          reason: "waiting_run",
          detail: `waiting for heartbeat for scheduled run at ${latest.toISOString()} (grace until ${deadline.toISOString()})`,
          expectedAt: latest,
          nextExpectedAt,
        };
      }
    }
    // Invalid/stale stored schedule falls back to interval semantics rather
    // than alerting on a configuration error the worker cannot explain.
  }

  const reference = toDate(monitor.lastPushedAt) ?? toDate(monitor.createdAt) ?? now;
  const staleForSec = Math.max(0, Math.round((nowMs - reference.getTime()) / 1000));
  const allowedSec = allowedSilenceSeconds(monitor);
  if (staleForSec > allowedSec) {
    return {
      ...base,
      ok: false,
      reason: "late",
      detail: `no heartbeat received for ${staleForSec}s (expected within ${allowedSec}s)`,
    };
  }
  return {
    ...base,
    ok: true,
    reason: "fresh",
    detail: "heartbeat received",
  };
}

/** Build the start/finish URLs from a base heartbeat URL. */
export function pushEventUrl(baseUrl: string, event: PushEvent): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set("event", event);
    return url.toString();
  } catch {
    return `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}event=${event}`;
  }
}

export function pushEventUrls(baseUrl: string): { start: string; finish: string } {
  return {
    start: pushEventUrl(baseUrl, "start"),
    finish: pushEventUrl(baseUrl, "finish"),
  };
}
