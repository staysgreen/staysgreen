/**
 * Worker meta-monitoring: periodically evaluates worker heartbeats, persists
 * healthy↔stale transitions atomically in `system_alert_state` (so multiple
 * API instances or restarts never duplicate alerts), and notifies workspace
 * owners/admins in-app plus by e-mail when SMTP is configured.
 */
import pino, { type Logger } from "pino";
import {
  WORKER_LIVENESS_ALERT_KEY,
  type NewUserEvent,
  type SystemAlertStatus,
} from "@staysgreen/db";
import type { Mailer } from "@staysgreen/mailer";
import type { Repos, WorkspaceAdminContact } from "./repositories";
import {
  applyWorkerInitialGrace,
  evaluateWorkerHealth,
  normalizeStaleThresholdSeconds,
} from "./system-health";

export const DEFAULT_SYSTEM_HEALTH_INTERVAL_MS = 30_000;
/** Safety cap for a single alert fan-out; matches the bell/notify caps. */
export const WORKER_ALERT_RECIPIENT_CAP = 500;

export const WORKER_STALE_EVENT = "system.worker_stale";
export const WORKER_RECOVERED_EVENT = "system.worker_recovered";

export type SystemMonitorRepos = Pick<
  Repos,
  | "listWorkerHeartbeats"
  | "ensureSystemAlertState"
  | "transitionSystemAlertStatus"
  | "markSystemAlertNotified"
  | "listWorkspaceAdminContacts"
  | "insertUserEvents"
>;

export interface SystemMonitorDeps {
  repos: SystemMonitorRepos;
  mailer?: Mailer | null;
  /** WORKER_STALE_SECONDS (default 120). */
  staleThresholdSeconds?: number;
  /** How often the background check runs (default 30s). */
  intervalMs?: number;
  /** Absolute dashboard base URL used in alert e-mails (optional). */
  dashboardUrl?: string | null;
  logger?: Logger;
  now?: () => Date;
}

export interface SystemHealthCheckResult {
  status: SystemAlertStatus;
  transitioned: boolean;
}

export interface SystemMonitorHandle {
  /** Clears the interval timer; safe to call more than once. */
  stop(): void;
  /** Runs one guarded check immediately (used by tests/shutdown tools). */
  checkNow(): Promise<void>;
}

const defaultLogger = pino({ level: process.env.LOG_LEVEL ?? "info" });

function normalizeIntervalMs(value: number | undefined): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 100 && value <= 3_600_000) {
    return Math.floor(value);
  }
  return DEFAULT_SYSTEM_HEALTH_INTERVAL_MS;
}

/** Pure: e-mail content for the stale/recovery transition notification. */
export function workerAlertEmailMessage(input: {
  status: SystemAlertStatus;
  staleThresholdSeconds: number;
  workspaceNames: string[];
  dashboardUrl?: string | null;
}): { subject: string; text: string } {
  const stale = input.status === "stale";
  const threshold = normalizeStaleThresholdSeconds(input.staleThresholdSeconds);
  const subject = stale
    ? "[DOWN] StaysGreen monitoring worker is stale"
    : "[UP] StaysGreen monitoring worker recovered";
  const headline = stale
    ? `No monitoring worker has reported a heartbeat for more than ${threshold} seconds.`
    : "A monitoring worker is reporting heartbeats again.";
  const detail = stale
    ? "Monitor checks are not running, so outages will not be detected or alerted until a worker recovers."
    : "Monitor checks, incidents and alerts are running normally again.";
  const workspaces =
    input.workspaceNames.length > 0
      ? `Workspaces where you are an owner or admin:\n${input.workspaceNames.map((n) => `- ${n}`).join("\n")}\n\n`
      : "";
  const base = input.dashboardUrl?.replace(/\/+$/, "") ?? "";
  const link = base ? `${base}/settings/health` : null;
  const troubleshooting = stale
    ? "Check the monitor container and its logs (for example: docker compose -f docker-compose.prod.yml logs monitor), then restart it.\n\n"
    : "";
  const text =
    `${headline}\n\n${detail}\n\n${workspaces}${troubleshooting}` +
    (link ? `Open system health: ${link}\n\n` : "Open Settings → System health in the dashboard.\n\n") +
    "— StaysGreen";
  return { subject, text };
}

interface RecipientGroup {
  email: string;
  workspaceNames: Set<string>;
}

function groupAdminContacts(contacts: WorkspaceAdminContact[]): RecipientGroup[] {
  const recipients = new Map<string, RecipientGroup>();
  for (const contact of contacts) {
    const email = contact.email.trim();
    if (!email) continue;
    const key = email.toLowerCase();
    let group = recipients.get(key);
    if (!group) {
      group = { email, workspaceNames: new Set() };
      recipients.set(key, group);
    }
    group.workspaceNames.add(contact.workspaceName);
  }
  return [...recipients.values()];
}

async function notifyWorkerTransition(
  deps: SystemMonitorDeps,
  input: {
    status: SystemAlertStatus;
    staleThresholdSeconds: number;
    contacts: WorkspaceAdminContact[];
  },
): Promise<void> {
  const logger = deps.logger ?? defaultLogger;
  const stale = input.status === "stale";
  const type = stale ? WORKER_STALE_EVENT : WORKER_RECOVERED_EVENT;
  const title = stale ? "Monitoring worker is not responding" : "Monitoring worker recovered";
  const body = stale
    ? `No worker heartbeat for more than ${input.staleThresholdSeconds} seconds. Monitor checks are not running.`
    : "A monitoring worker is reporting heartbeats again. Monitor checks and alerts are running normally.";
  const contacts = input.contacts.slice(0, WORKER_ALERT_RECIPIENT_CAP);

  if (contacts.length > 0) {
    const events: NewUserEvent[] = contacts.map((contact) => ({
      userId: contact.userId,
      workspaceId: contact.workspaceId,
      type,
      title,
      body,
      link: "/settings/health",
    }));
    try {
      await deps.repos.insertUserEvents(events);
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err), type },
        "worker alert in-app notifications failed",
      );
    }
  }

  const mailer = deps.mailer ?? null;
  if (!mailer) return;
  const recipients = groupAdminContacts(contacts);
  let sent = 0;
  let failed = 0;
  for (const recipient of recipients) {
    const { subject, text } = workerAlertEmailMessage({
      status: input.status,
      staleThresholdSeconds: input.staleThresholdSeconds,
      workspaceNames: [...recipient.workspaceNames],
      dashboardUrl: deps.dashboardUrl ?? null,
    });
    try {
      const ok = await mailer.send(recipient.email, subject, text);
      if (ok) sent++;
      else failed++;
    } catch (err) {
      failed++;
      logger.warn(
        { err: err instanceof Error ? err.message : String(err), email: recipient.email },
        "worker alert e-mail failed",
      );
    }
  }
  logger.info({ status: input.status, sent, failed }, "worker alert e-mails dispatched");
}

/**
 * Runs one liveness evaluation. Returns whether a persisted transition was
 * claimed; only the winner of `transitionSystemAlertStatus` sends notifications.
 */
export async function runSystemHealthCheck(
  deps: SystemMonitorDeps,
): Promise<SystemHealthCheckResult> {
  const logger = deps.logger ?? defaultLogger;
  const now = (deps.now ?? (() => new Date()))();
  const threshold = normalizeStaleThresholdSeconds(deps.staleThresholdSeconds);
  const key = WORKER_LIVENESS_ALERT_KEY;
  const state = await deps.repos.ensureSystemAlertState(key, now);
  const heartbeats = await deps.repos.listWorkerHeartbeats();
  const evaluation = applyWorkerInitialGrace(
    evaluateWorkerHealth(heartbeats, threshold, now),
    state,
    threshold,
    now,
  );
  const observed = evaluation.status;
  if (observed === state.status) {
    return { status: observed, transitioned: false };
  }

  // Atomic conditional UPDATE: multiple API instances racing on the same
  // transition produce exactly one non-null row.
  const transitionedState = await deps.repos.transitionSystemAlertStatus(key, observed, now);
  if (!transitionedState) {
    logger.info({ observed }, "worker health transition already claimed by another API instance");
    return { status: observed, transitioned: false };
  }

  if (observed === "stale") {
    logger.warn(
      { workerCount: evaluation.workerCount, heartbeatAgeSeconds: evaluation.heartbeatAgeSeconds, thresholdSeconds: threshold },
      "monitoring worker is stale",
    );
  } else {
    logger.info(
      { workerCount: evaluation.workerCount, heartbeatAgeSeconds: evaluation.heartbeatAgeSeconds },
      "monitoring worker recovered",
    );
  }

  try {
    const contacts = await deps.repos.listWorkspaceAdminContacts();
    await notifyWorkerTransition(deps, { status: observed, staleThresholdSeconds: threshold, contacts });
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), status: observed },
      "worker alert notifications failed",
    );
  }

  try {
    await deps.repos.markSystemAlertNotified(key, now);
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      "failed to record worker alert notification timestamp",
    );
  }

  return { status: observed, transitioned: true };
}

/**
 * Starts the background self-monitor timer. Runs one check immediately (fresh
 * installs are protected by the initial grace window), then on the interval.
 * `stop()` clears the timer for clean shutdown.
 */
export function startSystemMonitor(deps: SystemMonitorDeps): SystemMonitorHandle {
  const logger = deps.logger ?? defaultLogger;
  const intervalMs = normalizeIntervalMs(deps.intervalMs);
  let stopped = false;
  let running = false;

  const tick = async (): Promise<void> => {
    if (stopped || running) return;
    running = true;
    try {
      await runSystemHealthCheck(deps);
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        "system health check failed",
      );
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), intervalMs);
  void tick();

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    checkNow: tick,
  };
}
