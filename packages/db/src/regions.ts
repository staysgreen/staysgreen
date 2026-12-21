/**
 * Pure regional multi-probe monitoring state machine and consensus rules.
 * No I/O — fully unit-tested with fake clocks (see regions.test.ts).
 *
 * Model
 * -----
 * Each regional worker (`PROBE_REGION`) runs the normal check loop and keeps
 * an independent per-region state in `monitor_region_states`:
 *   - `status`: "up" | "degraded" | "down" | "pending" for that region alone
 *   - `consecutive_failures`: consecutive failed checks in that region
 *   - `consecutive_slow`: consecutive slow-but-successful checks (degraded)
 * Both `failureThreshold` and the optional response-time degradation threshold
 * (`responseTimeThresholdMs` / `responseTimeThresholdConsecutive`) are applied
 * PER REGION exactly like the legacy single-probe state machine: a region
 * flips to "down" on its Nth consecutive failure or to "degraded" on its Nth
 * consecutive slow success; any fast success in that region resets it to "up".
 *
 * Consensus
 * ---------
 * The monitor flips to "down" (and an availability incident opens) when at
 * least `minFailedRegions` DISTINCT regions have a fresh (inside the
 * confirmation window) regional status of "down".
 *   - default `minFailedRegions = 1`: any confirmed failing region is enough
 *     (same alerting sensitivity as the legacy single-probe worker).
 *   - `minFailedRegions = 2` with three regions: one region failing is ignored
 *     (avoids one-sided network false positives); two distinct fresh failing
 *     regions flip the monitor down.
 *   - Stale regional states (no check within the confirmation window) are
 *     ignored, so an old failure from a dead probe can never combine with a
 *     current one indefinitely.
 * Performance degradation uses the same distinct-region confirmation count:
 * the monitor flips to "degraded" (opening a performance incident) when at
 * least `minFailedRegions` fresh regions are "degraded" and fewer than
 * `minFailedRegions` regions are "down" (availability outage wins).
 *   - Recovery from "down" or "degraded" requires fresh evidence of success:
 *     down -> up/degraded when fresh failing regions drop below
 *     `minFailedRegions` AND at least one fresh region reports "up" or
 *     "degraded" (availability OK); degraded -> up when fewer than
 *     `minFailedRegions` fresh regions are degraded AND at least one fresh
 *     region reports "up" (a fast success). Merely letting failures expire
 *     with no fresh success keeps an open incident until a success arrives.
 *   - While not down/degraded: any fresh "up" promotes/keeps "up"; otherwise
 *     the previous status is preserved (pending stays pending while below
 *     threshold / below consensus).
 *   - `paused` monitors are never transitioned.
 *   - If `minFailedRegions` exceeds the number of actively reporting regions,
 *     the monitor can never confirm an outage/degradation — self-hosters
 *     should set it to at most the number of deployed regional probes.
 *
 * Confirmation window
 * -------------------
 * Derived per monitor from its interval, timeout and thresholds:
 *   max(2 * interval, effectiveThreshold * interval + 2 * timeout)
 * where effectiveThreshold is failureThreshold (or the slow-success threshold
 * when degradation is enabled and larger). It is long enough for every region
 * to accumulate its consecutive threshold across one full check cycle plus
 * timeout slack, while still bounding how long a stale state counts.
 */
import type { MonitorRegionState } from "./schema/probes";

export type RegionStatus = "up" | "degraded" | "down" | "pending";
export type MonitorLifecycleStatus = "up" | "degraded" | "down" | "paused" | "pending";
export type RegionIncidentKind = "availability" | "performance";

export interface RegionIncidentDirective {
  action: "open" | "close";
  kind: RegionIncidentKind;
}

export interface RegionThresholdState {
  status: RegionStatus;
  consecutiveFailures: number;
  consecutiveSlow?: number;
}

export interface RegionThresholdDecision {
  status: RegionStatus;
  consecutiveFailures: number;
  consecutiveSlow: number;
}

export interface RegionStateSnapshot {
  region: string;
  status: RegionStatus;
  consecutiveFailures: number;
  consecutiveSlow: number;
  lastCheckedAt: Date | null;
  lastOk: boolean | null;
  lastResponseTimeMs: number | null;
  lastError: string | null;
}

export interface ConfirmationWindowParams {
  intervalSeconds: number;
  timeoutSeconds?: number;
  failureThreshold?: number;
  responseTimeThresholdMs?: number | null;
  responseTimeThresholdConsecutive?: number | null;
}

/**
 * Bounded confirmation window in seconds (see module comment). Defensive
 * defaults/clamps keep malformed monitor rows finite and positive.
 */
export function confirmationWindowSeconds(params: ConfirmationWindowParams): number {
  const rawInterval = Number(params.intervalSeconds);
  const interval = Number.isFinite(rawInterval) && rawInterval > 0 ? rawInterval : 60;
  const rawTimeout = Number(params.timeoutSeconds ?? 0);
  const timeout = Number.isFinite(rawTimeout) && rawTimeout >= 0 ? rawTimeout : 0;
  const rawThreshold = Number(params.failureThreshold ?? 1);
  const failureThreshold =
    Number.isFinite(rawThreshold) && rawThreshold >= 1 ? Math.floor(rawThreshold) : 1;
  const degradationEnabled =
    params.responseTimeThresholdMs != null &&
    Number.isFinite(Number(params.responseTimeThresholdMs)) &&
    Number(params.responseTimeThresholdMs) > 0;
  const rawSlowThreshold = Number(params.responseTimeThresholdConsecutive ?? 3);
  const slowThreshold = degradationEnabled
    ? slowConsecutiveThreshold(rawSlowThreshold)
    : 1;
  const effectiveThreshold = Math.max(failureThreshold, slowThreshold);
  return Math.max(2 * interval, effectiveThreshold * interval + 2 * timeout);
}

export function confirmationWindowMs(params: ConfirmationWindowParams): number {
  return confirmationWindowSeconds(params) * 1000;
}

/** True when a check timestamp is inside [now - windowMs, now] (future = fresh). */
export function isRegionFresh(
  lastCheckedAt: Date | null | undefined,
  now: Date,
  windowMs: number,
): boolean {
  if (!lastCheckedAt) return false;
  const checked = lastCheckedAt.getTime();
  if (!Number.isFinite(checked) || !Number.isFinite(now.getTime())) return false;
  const window = Number.isFinite(windowMs) && windowMs >= 0 ? windowMs : 0;
  return now.getTime() - checked <= window;
}

/** True when a successful check exceeds the configured response-time threshold. */
export function isSlowSuccess(
  ok: boolean,
  responseTimeMs: number | null | undefined,
  responseTimeThresholdMs: number | null | undefined,
): boolean {
  if (!ok || responseTimeMs == null || responseTimeThresholdMs == null) return false;
  if (!Number.isFinite(responseTimeThresholdMs) || responseTimeThresholdMs <= 0) return false;
  return responseTimeMs > responseTimeThresholdMs;
}

function slowConsecutiveThreshold(value: number | null | undefined): number {
  const raw = Number(value ?? 3);
  // Mirror the legacy `responseTimeThresholdConsecutive || 3` fallback
  // (0 / NaN / missing -> 3) then clamp to the 1..10 bounds.
  const effective = raw || 3;
  if (!Number.isFinite(effective)) return 3;
  return Math.max(1, Math.min(10, Math.floor(effective)));
}

/**
 * Per-region threshold transition — the same consecutive-failure and
 * response-time degradation semantics as the legacy `decideWithThreshold` in
 * apps/monitor/src/incident.ts, without the global incident directives.
 */
export function decideRegionState(
  previous: RegionThresholdState | null | undefined,
  ok: boolean,
  failureThreshold: number,
  responseTimeMs: number | null | undefined = null,
  responseTimeThresholdMs: number | null | undefined = null,
  responseTimeThresholdConsecutive: number | null | undefined = 3,
): RegionThresholdDecision {
  const rawThreshold = Number(failureThreshold);
  const threshold =
    Number.isFinite(rawThreshold) && rawThreshold >= 1 ? Math.floor(rawThreshold) : 1;
  const prev: RegionThresholdState = previous ?? {
    status: "pending",
    consecutiveFailures: 0,
    consecutiveSlow: 0,
  };
  const prevSlow = Math.max(0, Math.floor(Number(prev.consecutiveSlow ?? 0) || 0));
  const slowThreshold = slowConsecutiveThreshold(responseTimeThresholdConsecutive);
  const slowEnabled =
    responseTimeThresholdMs != null &&
    Number.isFinite(Number(responseTimeThresholdMs)) &&
    Number(responseTimeThresholdMs) > 0;

  if (ok) {
    const slow = slowEnabled ? isSlowSuccess(true, responseTimeMs, responseTimeThresholdMs) : false;
    const consecutiveSlow = slowEnabled ? (slow ? prevSlow + 1 : 0) : 0;

    if (prev.status === "down") {
      if (slow && consecutiveSlow >= slowThreshold) {
        return { status: "degraded", consecutiveFailures: 0, consecutiveSlow };
      }
      return { status: "up", consecutiveFailures: 0, consecutiveSlow };
    }
    if (prev.status === "degraded") {
      if (slow) {
        return { status: "degraded", consecutiveFailures: 0, consecutiveSlow };
      }
      return { status: "up", consecutiveFailures: 0, consecutiveSlow: 0 };
    }
    // up or pending
    if (slow && consecutiveSlow >= slowThreshold) {
      return { status: "degraded", consecutiveFailures: 0, consecutiveSlow };
    }
    return { status: "up", consecutiveFailures: 0, consecutiveSlow };
  }

  // Failed check: slow streaks are broken.
  const failures = Math.max(0, Math.floor(Number(prev.consecutiveFailures) || 0)) + 1;
  if (prev.status === "down") {
    return { status: "down", consecutiveFailures: failures, consecutiveSlow: 0 };
  }
  if (failures >= threshold) {
    return { status: "down", consecutiveFailures: failures, consecutiveSlow: 0 };
  }
  return { status: prev.status, consecutiveFailures: failures, consecutiveSlow: 0 };
}

export interface RegionalConsensusInput {
  currentStatus: MonitorLifecycleStatus;
  regionStates: RegionStateSnapshot[];
  now: Date;
  minFailedRegions: number;
  windowMs: number;
}

export interface RegionalConsensusDecision {
  status: MonitorLifecycleStatus;
  /** Every incident transition this consensus requires, in execution order. */
  incidents: RegionIncidentDirective[];
  /** Primary incident action summary (first directive, or null). */
  incident: "open" | "close" | null;
  /** Kind of the primary incident directive, if any. */
  incidentKind: RegionIncidentKind | null;
  /** Fresh regions whose regional status is "down" (sorted). */
  failedRegions: string[];
  /** Fresh regions whose regional status is "degraded" (sorted). */
  degradedRegions: string[];
  /** Fresh regions that reported inside the confirmation window (sorted). */
  activeRegions: string[];
  /** Max consecutive failures across fresh regions (persisted on the monitor row). */
  consecutiveFailures: number;
  /** Max consecutive slow successes across fresh regions (persisted). */
  consecutiveSlow: number;
}

function transitionIncidents(
  previous: MonitorLifecycleStatus,
  next: MonitorLifecycleStatus,
): RegionIncidentDirective[] {
  if (previous === "paused" || previous === next) return [];
  const incidents: RegionIncidentDirective[] = [];
  if (previous === "down" && next !== "down") {
    incidents.push({ action: "close", kind: "availability" });
  }
  if (previous === "degraded" && next !== "degraded") {
    incidents.push({ action: "close", kind: "performance" });
  }
  if (next === "down" && previous !== "down") {
    incidents.push({ action: "open", kind: "availability" });
  }
  if (next === "degraded" && previous !== "degraded") {
    incidents.push({ action: "open", kind: "performance" });
  }
  return incidents;
}

/**
 * Global consensus transition for one monitor evaluation. Pure and
 * deterministic; see the module header for the exact rules.
 */
export function decideRegionalConsensus(input: RegionalConsensusInput): RegionalConsensusDecision {
  const rawMin = Number(input.minFailedRegions);
  const minFailed = Number.isFinite(rawMin) && rawMin >= 1 ? Math.floor(rawMin) : 1;

  const active = input.regionStates.filter((s) =>
    isRegionFresh(s.lastCheckedAt, input.now, input.windowMs),
  );
  const activeRegions = active.map((s) => s.region).sort();
  const failedRegions = active
    .filter((s) => s.status === "down")
    .map((s) => s.region)
    .sort();
  const degradedRegions = active
    .filter((s) => s.status === "degraded")
    .map((s) => s.region)
    .sort();
  const upRegions = active.filter((s) => s.status === "up");
  const consecutiveFailures = active.reduce((max, s) => {
    const n = Number.isFinite(s.consecutiveFailures) ? Math.floor(s.consecutiveFailures) : 0;
    return Math.max(max, n);
  }, 0);
  const consecutiveSlow = active.reduce((max, s) => {
    const n = Number.isFinite(s.consecutiveSlow) ? Math.floor(s.consecutiveSlow) : 0;
    return Math.max(max, n);
  }, 0);

  const base = {
    failedRegions,
    degradedRegions,
    activeRegions,
    consecutiveFailures,
    consecutiveSlow,
  };

  if (input.currentStatus === "paused") {
    return { ...base, status: "paused", incidents: [], incident: null, incidentKind: null };
  }

  const enoughFailed = failedRegions.length >= minFailed;
  const enoughDegraded = degradedRegions.length >= minFailed;

  let status: MonitorLifecycleStatus;
  if (enoughFailed) {
    status = "down";
  } else if (input.currentStatus === "down") {
    // Recovery from an availability outage needs a fresh availability-OK
    // region ("up" or "degraded"); expiring failures alone never silently close.
    if (upRegions.length > 0 || degradedRegions.length > 0) {
      status = enoughDegraded ? "degraded" : "up";
    } else {
      status = "down";
    }
  } else if (enoughDegraded) {
    status = "degraded";
  } else if (input.currentStatus === "degraded") {
    // Recovery from degraded requires fresh normal (fast) success.
    status = upRegions.length > 0 ? "up" : "degraded";
  } else if (upRegions.length > 0) {
    status = "up";
  } else {
    // Preserve previous up/pending status below threshold / below consensus.
    status = input.currentStatus;
  }

  const incidents = transitionIncidents(input.currentStatus, status);
  return {
    ...base,
    status,
    incidents,
    incident: incidents[0]?.action ?? null,
    incidentKind: incidents[0]?.kind ?? null,
  };
}

/** Maps a stored region row to the pure snapshot shape (clamps impossible paused). */
export function toRegionStateSnapshot(row: MonitorRegionState): RegionStateSnapshot {
  const status: RegionStatus =
    row.status === "up" || row.status === "degraded" || row.status === "down"
      ? row.status
      : "pending";
  return {
    region: row.region,
    status,
    consecutiveFailures: row.consecutiveFailures,
    consecutiveSlow: row.consecutiveSlow,
    lastCheckedAt: row.lastCheckedAt,
    lastOk: row.lastOk,
    lastResponseTimeMs: row.lastResponseTimeMs,
    lastError: row.lastError,
  };
}
