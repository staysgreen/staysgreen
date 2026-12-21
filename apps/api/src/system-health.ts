/**
 * Pure worker-liveness evaluation and response shapes for the system health
 * endpoints and self-monitor. No I/O — easy to reason about and unit-test.
 */
import type { WorkerHeartbeatRecord } from "@staysgreen/db";

export type WorkerHealthStatus = "healthy" | "stale";
export type SystemHealthStatus = "healthy" | "stale" | "error";

export interface WorkerHealthView {
  id: string;
  startedAt: string;
  lastSeenAt: string;
  /** Seconds since lastSeenAt (0 when slightly in the future due to clock skew). */
  ageSeconds: number;
  uptimeSeconds: number;
  status: WorkerHealthStatus;
  version: string | null;
  region: string | null;
}

export interface WorkerHealthEvaluation {
  status: WorkerHealthStatus;
  healthy: boolean;
  /** Newest heartbeat timestamp as ISO, or null when no worker ever reported. */
  lastHeartbeatAt: string | null;
  heartbeatAgeSeconds: number | null;
  workers: WorkerHealthView[];
  workerCount: number;
  healthyWorkerCount: number;
}

export interface SystemAlertSummary {
  status: WorkerHealthStatus;
  since: string;
  lastNotifiedAt: string | null;
}

export interface SystemStatusResponse {
  status: WorkerHealthStatus;
  healthy: boolean;
  staleThresholdSeconds: number;
  checkedAt: string;
  lastHeartbeatAt: string | null;
  heartbeatAgeSeconds: number | null;
  canViewDetails: boolean;
  alert: SystemAlertSummary | null;
}

export interface SystemHealthResponse {
  status: SystemHealthStatus;
  healthy: boolean;
  workerStatus: WorkerHealthStatus;
  checkedAt: string;
  staleThresholdSeconds: number;
  lastHeartbeatAt: string | null;
  heartbeatAgeSeconds: number | null;
  workers: WorkerHealthView[];
  workerCount: number;
  healthyWorkerCount: number;
  database: {
    status: "ok" | "error";
    latencyMs: number;
  };
  monitors: {
    lastCheckAt: string | null;
    due: number;
    overdue: number;
  };
  alert: SystemAlertSummary | null;
}

/** Normalises the stale threshold so bad callers can never disable liveness. */
export function normalizeStaleThresholdSeconds(value: number | undefined | null): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 86_400) {
    return value;
  }
  return 120;
}

/**
 * Evaluates worker liveness:
 * - a worker is fresh while now - lastSeenAt <= staleThresholdSeconds
 * - the system is healthy while at least one worker is fresh
 * - no heartbeats at all (or only invalid timestamps) → stale
 *
 * Workers are returned most-recently-seen first; ages are whole seconds,
 * clamped at 0 so a little clock skew never renders negative ages.
 */
export function evaluateWorkerHealth(
  heartbeats: WorkerHeartbeatRecord[],
  staleThresholdSeconds: number,
  now: Date,
): WorkerHealthEvaluation {
  const threshold = normalizeStaleThresholdSeconds(staleThresholdSeconds);
  const nowMs = now.getTime();
  const workers: WorkerHealthView[] = [];

  for (const heartbeat of heartbeats) {
    const startedMs = heartbeat.startedAt.getTime();
    const seenMs = heartbeat.lastSeenAt.getTime();
    if (!Number.isFinite(startedMs) || !Number.isFinite(seenMs)) continue;
    const ageSeconds = Math.max(0, Math.floor((nowMs - seenMs) / 1000));
    const status: WorkerHealthStatus = ageSeconds <= threshold ? "healthy" : "stale";
    workers.push({
      id: heartbeat.workerId,
      startedAt: heartbeat.startedAt.toISOString(),
      lastSeenAt: heartbeat.lastSeenAt.toISOString(),
      ageSeconds,
      uptimeSeconds: Math.max(0, Math.floor((nowMs - startedMs) / 1000)),
      status,
      version: heartbeat.version,
      region: heartbeat.region,
    });
  }

  workers.sort((a, b) => {
    const diff = Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

  const healthyWorkerCount = workers.filter((w) => w.status === "healthy").length;
  const healthy = healthyWorkerCount > 0;
  const newest = workers[0] ?? null;
  return {
    status: healthy ? "healthy" : "stale",
    healthy,
    lastHeartbeatAt: newest?.lastSeenAt ?? null,
    heartbeatAgeSeconds: newest?.ageSeconds ?? null,
    workers,
    workerCount: workers.length,
    healthyWorkerCount,
  };
}

/**
 * Fresh installs: before any worker has ever sent a heartbeat, the API starts
 * first (the monitor depends on API health). Keep the status healthy during
 * the first `staleThresholdSeconds` from the alert-state row's creation so
 * the stack does not page owners in the few seconds before the worker boots.
 * Once a heartbeat exists, normal freshness rules apply immediately.
 */
export function applyWorkerInitialGrace(
  evaluation: WorkerHealthEvaluation,
  state: { status: WorkerHealthStatus; since: Date } | null,
  staleThresholdSeconds: number,
  now: Date,
): WorkerHealthEvaluation {
  if (evaluation.lastHeartbeatAt !== null) return evaluation;
  if (!state || state.status !== "healthy") return evaluation;
  const sinceMs = state.since.getTime();
  if (!Number.isFinite(sinceMs)) return evaluation;
  const threshold = normalizeStaleThresholdSeconds(staleThresholdSeconds);
  if (now.getTime() - sinceMs < threshold * 1000) {
    return { ...evaluation, status: "healthy", healthy: true };
  }
  return evaluation;
}
