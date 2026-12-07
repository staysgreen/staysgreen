/**
 * Push (heartbeat) monitor expiry — pure, no I/O, fully unit-tested with an
 * injected clock.
 *
 * Push monitors are never executed by the check executor. Instead the
 * scheduler claims them (claimLatePushMonitors in @staysgreen/db) when
 * they are OVERDUE or RECOVERED, and this module turns the monitor row +
 * current time into the synthetic CheckOutcome that flows through the SAME
 * processCheck path as every other check type: check row → status +
 * consecutive-failure count → incident open/close → notifications.
 *
 * Grace design:
 * - A push monitor is late when `now - coalesce(last_pushed_at, created_at)`
 *   exceeds `intervalSeconds + graceSeconds`. A monitor that has never been
 *   pushed is measured from its creation, so a forgotten heartbeat does not
 *   stay "pending" forever.
 * - `graceSeconds` is per-monitor and optional: null defaults to
 *   `intervalSeconds`, i.e. the total tolerated silence is 2 × interval.
 *   (For a 60s heartbeat that is 120s of grace; for an hourly cron, 2h.)
 *   Per-monitor configurability matters because cron schedules vary wildly
 *   and a fixed multiplier is either too twitchy (fast jobs) or too slow
 *   (hourly jobs).
 * - Late evaluations repeat once per interval while the heartbeat stays away,
 *   so `failureThreshold` semantics apply to lateness exactly like to failed
 *   network checks (threshold 1 = instant down).
 */
import type { CheckOutcome, Monitor } from "@staysgreen/db";

/** Seconds of tolerated silence beyond the interval for a push monitor. */
export function effectiveGraceSeconds(monitor: Pick<Monitor, "intervalSeconds" | "graceSeconds">): number {
  return monitor.graceSeconds ?? monitor.intervalSeconds;
}

/** Total seconds a push monitor may stay silent before it is flagged late. */
export function allowedSilenceSeconds(
  monitor: Pick<Monitor, "intervalSeconds" | "graceSeconds">,
): number {
  return monitor.intervalSeconds + effectiveGraceSeconds(monitor);
}

/**
 * Synthetic outcome for one worker-side push evaluation:
 * - heartbeat stale past the allowed silence → a FAILED check ("no heartbeat
 *   received for Ns"), which opens/maintains the incident via the normal path;
 * - heartbeat fresh (recovery claim after a late ping arrived) → an OK check,
 *   which promotes pending → up, resets the failure counter and closes any
 *   still-open incident (with notifications) via the normal path.
 */
export function pushExpiryOutcome(
  monitor: Monitor,
  now: Date = new Date(),
): CheckOutcome {
  const reference = monitor.lastPushedAt ?? monitor.createdAt;
  const staleForSec = Math.max(0, Math.round((now.getTime() - reference.getTime()) / 1000));
  const allowedSec = allowedSilenceSeconds(monitor);
  if (staleForSec > allowedSec) {
    return {
      ok: false,
      responseTimeMs: null,
      error: `no heartbeat received for ${staleForSec}s (expected within ${allowedSec}s)`,
    };
  }
  return { ok: true, responseTimeMs: null, message: "heartbeat received" };
}
