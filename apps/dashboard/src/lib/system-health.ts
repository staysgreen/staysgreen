/**
 * Dashboard-side types, guards and deterministic formatters for the system
 * health endpoints. Pure (no next/headers) so both server and client
 * components can import it.
 */

export type WorkerHealthStatus = "healthy" | "stale";
export type SystemHealthStatus = "healthy" | "stale" | "error";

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

export interface WorkerHealthView {
  id: string;
  startedAt: string;
  lastSeenAt: string;
  ageSeconds: number;
  uptimeSeconds: number;
  status: WorkerHealthStatus;
  version: string | null;
  region: string | null;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates the sanitised liveness payload before the banner trusts it. */
export function isSystemStatusPayload(value: unknown): value is SystemStatusResponse {
  if (!isRecord(value)) return false;
  return (
    (value.status === "healthy" || value.status === "stale") &&
    typeof value.healthy === "boolean" &&
    typeof value.staleThresholdSeconds === "number" &&
    Number.isFinite(value.staleThresholdSeconds) &&
    typeof value.checkedAt === "string" &&
    typeof value.canViewDetails === "boolean" &&
    (value.lastHeartbeatAt === null || typeof value.lastHeartbeatAt === "string") &&
    (value.heartbeatAgeSeconds === null ||
      (typeof value.heartbeatAgeSeconds === "number" &&
        Number.isFinite(value.heartbeatAgeSeconds)))
  );
}

/** Validates the detailed health payload; malformed responses surface an error. */
export function isSystemHealthPayload(value: unknown): value is SystemHealthResponse {
  if (!isRecord(value)) return false;
  if (
    value.status !== "healthy" &&
    value.status !== "stale" &&
    value.status !== "error"
  ) {
    return false;
  }
  if (value.workerStatus !== "healthy" && value.workerStatus !== "stale") {
    return false;
  }
  if (!isRecord(value.database) || !isRecord(value.monitors)) return false;
  if (!Array.isArray(value.workers)) return false;
  if (typeof value.staleThresholdSeconds !== "number") return false;
  if (typeof value.checkedAt !== "string") return false;
  const db = value.database;
  if (db.status !== "ok" && db.status !== "error") return false;
  if (typeof db.latencyMs !== "number") return false;
  const monitors = value.monitors;
  if (
    (monitors.lastCheckAt !== null && typeof monitors.lastCheckAt !== "string") ||
    typeof monitors.due !== "number" ||
    typeof monitors.overdue !== "number"
  ) {
    return false;
  }
  return value.workers.every((worker) => {
    if (!isRecord(worker)) return false;
    return (
      typeof worker.id === "string" &&
      typeof worker.startedAt === "string" &&
      typeof worker.lastSeenAt === "string" &&
      typeof worker.ageSeconds === "number" &&
      (worker.status === "healthy" || worker.status === "stale")
    );
  });
}

/** Coarse relative age ("just now", "12s ago", "3m ago", "2h ago", "4d ago"). */
export function formatAge(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "never";
  const s = Math.max(0, Math.floor(seconds));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

/** Deterministic UTC timestamp; returns "Invalid date" for garbage input. */
export function formatUtc(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  return `${date.toISOString().replace("T", " ").slice(0, 19)} UTC`;
}

/** Elapsed time between two API-provided ISO timestamps (never depends on client clock). */
export function formatAgeBetween(nowIso: string, pastIso: string | null): string {
  if (!pastIso) return "—";
  const now = Date.parse(nowIso);
  const past = Date.parse(pastIso);
  if (!Number.isFinite(now) || !Number.isFinite(past)) return "Invalid date";
  return formatAge(Math.max(0, Math.floor((now - past) / 1000)));
}

/** Human duration for worker uptime ("45s", "12m", "3h 20m", "2d 4h"). */
export function formatUptime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
