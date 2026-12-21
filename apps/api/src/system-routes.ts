/**
 * System health API routes. Authenticated through the app's /v1/* middleware;
 * detailed internals are limited to workspace owners/admins. Public /health
 * stays minimal in app.ts.
 */
import { Hono } from "hono";
import { WORKER_LIVENESS_ALERT_KEY } from "@staysgreen/db";
import type { AppEnv } from "./app";
import type { Repos } from "./repositories";
import { canManage } from "./roles";
import {
  applyWorkerInitialGrace,
  evaluateWorkerHealth,
  normalizeStaleThresholdSeconds,
  type SystemAlertSummary,
  type SystemHealthResponse,
  type SystemStatusResponse,
} from "./system-health";
import type { SystemAlertStateRecord, SystemMonitorStats } from "@staysgreen/db";

export interface SystemRouteOptions {
  /** Heartbeat older than this is stale (WORKER_STALE_SECONDS). */
  staleThresholdSeconds: number;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
}

function alertSummary(state: SystemAlertStateRecord | null): SystemAlertSummary | null {
  if (!state) return null;
  return {
    status: state.status,
    since: state.since.toISOString(),
    lastNotifiedAt: state.lastNotifiedAt?.toISOString() ?? null,
  };
}

const EMPTY_STATS: SystemMonitorStats = {
  lastCheckAt: null,
  dueMonitors: 0,
  overdueMonitors: 0,
};

export function createSystemRoutes(repos: Repos, options: SystemRouteOptions): Hono<AppEnv> {
  const staleThresholdSeconds = normalizeStaleThresholdSeconds(options.staleThresholdSeconds);
  const nowFn = options.now ?? (() => new Date());
  const app = new Hono<AppEnv>();

  /**
   * Sanitised liveness summary for every authenticated workspace member:
   * enough for the dashboard banner without exposing worker ids, versions,
   * database latency or monitor backlog to viewers.
   */
  app.get("/status", async (c) => {
    const now = nowFn();
    const [heartbeats, state] = await Promise.all([
      repos.listWorkerHeartbeats(),
      repos.getSystemAlertState(WORKER_LIVENESS_ALERT_KEY),
    ]);
    const evaluation = applyWorkerInitialGrace(
      evaluateWorkerHealth(heartbeats, staleThresholdSeconds, now),
      state,
      staleThresholdSeconds,
      now,
    );
    const body: SystemStatusResponse = {
      status: evaluation.status,
      healthy: evaluation.healthy,
      staleThresholdSeconds,
      checkedAt: now.toISOString(),
      lastHeartbeatAt: evaluation.lastHeartbeatAt,
      heartbeatAgeSeconds: evaluation.heartbeatAgeSeconds,
      canViewDetails: canManage(c.get("role")),
      alert: alertSummary(state),
    };
    return c.json(body);
  });

  /**
   * Full system health view for workspace owners/admins: workers, database
   * ping latency, last check time, due/overdue monitor counts and persisted
   * alert state.
   */
  app.get("/health", async (c) => {
    if (!canManage(c.get("role"))) return c.json({ error: "forbidden" }, 403);

    const now = nowFn();
    const pingStarted = performance.now();
    let databaseOk = true;
    try {
      await repos.pingDatabase();
    } catch {
      databaseOk = false;
    }
    const latencyMs = Math.round((performance.now() - pingStarted) * 100) / 100;

    let heartbeats: Awaited<ReturnType<Repos["listWorkerHeartbeats"]>> = [];
    let stats: SystemMonitorStats = EMPTY_STATS;
    let state: SystemAlertStateRecord | null = null;
    let dataOk = true;
    try {
      [heartbeats, stats, state] = await Promise.all([
        repos.listWorkerHeartbeats(),
        repos.getSystemMonitorStats(),
        repos.getSystemAlertState(WORKER_LIVENESS_ALERT_KEY),
      ]);
    } catch {
      dataOk = false;
    }

    const dbOk = databaseOk && dataOk;
    const evaluation = applyWorkerInitialGrace(
      evaluateWorkerHealth(heartbeats, staleThresholdSeconds, now),
      state,
      staleThresholdSeconds,
      now,
    );
    const workerStatus = evaluation.status;
    const status = !dbOk ? "error" : workerStatus === "stale" ? "stale" : "healthy";

    const body: SystemHealthResponse = {
      status,
      healthy: status === "healthy",
      workerStatus,
      checkedAt: now.toISOString(),
      staleThresholdSeconds,
      lastHeartbeatAt: evaluation.lastHeartbeatAt,
      heartbeatAgeSeconds: evaluation.heartbeatAgeSeconds,
      workers: evaluation.workers,
      workerCount: evaluation.workerCount,
      healthyWorkerCount: evaluation.healthyWorkerCount,
      database: { status: dbOk ? "ok" : "error", latencyMs },
      monitors: {
        lastCheckAt: stats.lastCheckAt?.toISOString() ?? null,
        due: stats.dueMonitors,
        overdue: stats.overdueMonitors,
      },
      alert: alertSummary(state),
    };
    return c.json(body);
  });

  return app;
}
