import type { CheckOutcome } from "@staysgreen/db";

type MonitorStatus = "up" | "down" | "paused" | "pending";

/**
 * Pure incident state machine — fully unit-tested, no I/O.
 *
 * A monitor goes "down" (and an incident opens) only after `failureThreshold`
 * CONSECUTIVE failed checks; any success resets the consecutive-failure count.
 * `failureThreshold = 1` reproduces the old immediate-alert behavior.
 *
 * Intermediate state: while failing below the threshold the monitor KEEPS its
 * previous status ("up"/"pending") — status answers "is this target
 * threshold-level healthy?", while partial degradation is still visible via
 * the persisted `consecutiveFailures` counter and the raw check rows. This is
 * the simplest honest model: no extra "degraded" status, no incident row, no
 * notifications until the threshold is actually reached.
 *
 * Threshold changes while failing are handled naturally by the next check:
 * - raised above the current count  → more failures needed, nothing else happens;
 * - lowered to/below current count  → the next failing check trips it
 *   (a success resets the counter instead).
 * An already-"down" monitor stays down (incident stays open) regardless of
 * threshold changes; only a success closes it.
 */

export interface MonitorCheckState {
  status: MonitorStatus;
  /** Consecutive failed checks BEFORE this outcome (from the monitor row). */
  consecutiveFailures: number;
}

export interface ThresholdDecision {
  status: MonitorStatus;
  /** Consecutive failed checks AFTER this outcome (persist on the monitor row). */
  consecutiveFailures: number;
  /** Incident action for this check, if any. */
  incident: "open" | "close" | null;
}

export function decideWithThreshold(
  state: MonitorCheckState,
  ok: boolean,
  failureThreshold: number,
): ThresholdDecision {
  // Defensive floor: a broken/legacy row must never disable alerting entirely.
  const threshold = Math.max(1, failureThreshold);

  if (state.status === "paused") {
    return { status: "paused", consecutiveFailures: state.consecutiveFailures, incident: null };
  }

  if (ok) {
    const wasDown = state.status === "down";
    return {
      // any success makes the monitor "up" (also promotes the initial "pending")
      status: "up",
      consecutiveFailures: 0,
      incident: wasDown ? "close" : null,
    };
  }

  const failures = state.consecutiveFailures + 1;
  if (state.status === "down") {
    // Already down: keep the open incident, keep counting.
    return { status: "down", consecutiveFailures: failures, incident: null };
  }
  if (failures >= threshold) {
    return { status: "down", consecutiveFailures: failures, incident: "open" };
  }
  // Failing below the threshold: still "up", nothing opened/closed.
  return { status: state.status, consecutiveFailures: failures, incident: null };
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
