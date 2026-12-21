import type { CheckOutcome } from "@staysgreen/db";

export type MonitorStatus = "up" | "degraded" | "down" | "paused" | "pending";
export type IncidentKind = "availability" | "performance";

/**
 * Pure incident state machine — fully unit-tested, no I/O.
 *
 * Two independent health signals drive status:
 *
 * 1. Availability: a monitor goes "down" (and an availability incident opens)
 *    only after `failureThreshold` CONSECUTIVE failed checks; any successful
 *    check resets the consecutive-failure count. `failureThreshold = 1`
 *    reproduces the old immediate-alert behavior.
 *
 * 2. Performance: when `responseTimeThresholdMs` is set, a successful check
 *    whose `responseTimeMs` exceeds it counts as slow. After
 *    `responseTimeThresholdConsecutive` consecutive slow checks the monitor
 *    flips to "degraded" (and a performance incident opens); the incident
 *    only opens once on the transition. A normal/fast success flips
 *    "degraded" back to "up" and resolves the performance incident. Checks
 *    that do not report a response time (e.g. push/heartbeat) or monitors
 *    with the threshold disabled ignore the performance rule.
 *
 * Combined transitions:
 * - up/pending + failures >= threshold → down (open availability). If the
 *   monitor was degraded, its open performance incident is closed/superseded
 *   and the availability incident opens — one open incident per condition.
 * - degraded + failures below threshold keeps "degraded" (still available,
 *   still slow) and resets the slow streak; reaching the failure threshold
 *   goes down as above.
 * - down + successful check: the availability incident closes and the
 *   counter resets. A fast success lands on "up"; a slow success lands on
 *   "degraded" only when the slow streak reached the threshold (e.g.
 *   consecutive=1), otherwise "up" (and the next slow streak can degrade it).
 * - degraded + fast/normal success → up (close performance). Already
 *   degraded monitors stay degraded on slow checks; threshold changes do not
 *   retroactively resolve an open incident (only a fast success does).
 * - paused monitors never transition.
 *
 * Slow checks are still successful availability checks: uptime counts them
 * as OK and consecutiveFailures resets to 0.
 */

export interface MonitorCheckState {
  status: MonitorStatus;
  /** Consecutive failed checks BEFORE this outcome (from the monitor row). */
  consecutiveFailures: number;
  /** Consecutive slow-but-successful checks BEFORE this outcome. */
  consecutiveSlow?: number;
}

export interface IncidentDirective {
  action: "open" | "close";
  kind: IncidentKind;
}

export interface ThresholdDecision {
  status: MonitorStatus;
  /** Consecutive failed checks AFTER this outcome (persist on the monitor row). */
  consecutiveFailures: number;
  /** Consecutive slow-but-successful checks AFTER this outcome (persist). */
  consecutiveSlow: number;
  /** Primary incident action (legacy single-action summary). */
  incident: "open" | "close" | null;
  /** Kind of the primary incident action, if any. */
  incidentKind: IncidentKind | null;
  /** Every incident action triggered by this outcome, in execution order. */
  incidents: IncidentDirective[];
}

/** True when a successful check exceeds the configured response-time threshold. */
export function isSlowCheck(
  ok: boolean,
  responseTimeMs: number | null | undefined,
  responseTimeThresholdMs: number | null | undefined,
): boolean {
  if (!ok || responseTimeMs == null || responseTimeThresholdMs == null) return false;
  if (!Number.isFinite(responseTimeThresholdMs) || responseTimeThresholdMs <= 0) return false;
  return responseTimeMs > responseTimeThresholdMs;
}

function decision(
  status: MonitorStatus,
  consecutiveFailures: number,
  consecutiveSlow: number,
  incidents: IncidentDirective[],
): ThresholdDecision {
  return {
    status,
    consecutiveFailures,
    consecutiveSlow,
    incident: incidents[0]?.action ?? null,
    incidentKind: incidents[0]?.kind ?? null,
    incidents,
  };
}

export function decideWithThreshold(
  state: MonitorCheckState,
  ok: boolean,
  failureThreshold: number,
  responseTimeMs: number | null = null,
  responseTimeThresholdMs: number | null = null,
  responseTimeThresholdConsecutive = 3,
): ThresholdDecision {
  // Defensive floors: broken/legacy rows must never disable alerting entirely.
  const threshold = Math.max(1, Math.floor(failureThreshold));
  const slowConsecutiveThreshold = Math.max(1, Math.min(10, Math.floor(responseTimeThresholdConsecutive || 3)));
  const prevSlow = Math.max(0, Math.floor(state.consecutiveSlow ?? 0));

  if (state.status === "paused") {
    return decision("paused", state.consecutiveFailures, prevSlow, []);
  }

  const slowEnabled =
    responseTimeThresholdMs != null &&
    Number.isFinite(responseTimeThresholdMs) &&
    responseTimeThresholdMs > 0;

  if (ok) {
    const slow = isSlowCheck(true, responseTimeMs, responseTimeThresholdMs);
    const consecutiveSlow = slowEnabled ? (slow ? prevSlow + 1 : 0) : 0;

    if (state.status === "down") {
      // Availability recovered: always close the availability incident.
      const incidents: IncidentDirective[] = [{ action: "close", kind: "availability" }];
      if (slow && consecutiveSlow >= slowConsecutiveThreshold) {
        // The target is reachable again but already crossed the slow streak.
        incidents.push({ action: "open", kind: "performance" });
        return decision("degraded", 0, consecutiveSlow, incidents);
      }
      return decision("up", 0, consecutiveSlow, incidents);
    }

    if (state.status === "degraded") {
      if (slow) {
        // Stay degraded; never open a duplicate performance incident.
        return decision("degraded", 0, consecutiveSlow, []);
      }
      // Normal/fast success (or the threshold was disabled): recover to up.
      return decision("up", 0, 0, [{ action: "close", kind: "performance" }]);
    }

    // up or pending
    if (slow && consecutiveSlow >= slowConsecutiveThreshold) {
      return decision("degraded", 0, consecutiveSlow, [{ action: "open", kind: "performance" }]);
    }
    return decision("up", 0, consecutiveSlow, []);
  }

  // Failed check: slow streaks are broken by a failure.
  const failures = state.consecutiveFailures + 1;
  if (state.status === "down") {
    // Already down: keep the open incident, keep counting.
    return decision("down", failures, 0, []);
  }
  if (failures >= threshold) {
    const incidents: IncidentDirective[] = [];
    if (state.status === "degraded") {
      // Escalation supersedes the performance incident (resolved in the worker).
      incidents.push({ action: "close", kind: "performance" });
    }
    incidents.push({ action: "open", kind: "availability" });
    return decision("down", failures, 0, incidents);
  }
  // Failing below the threshold: keep the previous status, no incident action.
  return decision(state.status, failures, 0, []);
}

/**
 * Single-shot helpers kept for callers that model the threshold=1 behavior
 * directly (both are special cases of decideWithThreshold).
 */
export function nextMonitorStatus(
  current: MonitorStatus,
  ok: boolean,
  consecutiveFailures = 0,
  failureThreshold = 1,
): MonitorStatus {
  return decideWithThreshold({ status: current, consecutiveFailures }, ok, failureThreshold).status;
}

export function incidentAction(
  current: MonitorStatus,
  ok: boolean,
  consecutiveFailures = 0,
  failureThreshold = 1,
): "open" | "close" | null {
  return decideWithThreshold({ status: current, consecutiveFailures }, ok, failureThreshold).incident;
}

export function outcomeFingerprint(outcome: CheckOutcome): string {
  return outcome.ok ? "ok" : outcome.error ?? "failed";
}
