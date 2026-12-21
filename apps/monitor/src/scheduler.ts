/**
 * Check scheduler: claims due monitors straight from PostgreSQL and executes
 * them. No external queue required — `FOR UPDATE SKIP LOCKED` makes this
 * safe to run in multiple worker replicas concurrently.
 */
import {
  claimDueMonitors,
  claimDueMonitorsForRegion,
  claimDueReminders,
  claimLatePushMonitors,
  getNotificationChannelConfig,
  insertNotificationDelivery,
  isEmailSuppressed,
  isMonitorInMaintenance,
  listMonitorNotificationChannels,
  pruneOldAuditLogs,
  pruneOldAuthEvents,
  pruneOldChecks,
  pruneOldMcpToolCalls,
  pruneOldNotificationDeliveries,
  pruneOldWorkerHeartbeats,
  pruneRateLimitBuckets,
  runHourlyRollup,
  upsertWorkerHeartbeat,
  type Db,
} from "@staysgreen/db";
import { createDeliveryRecorder, type DeliveryRecorder } from "@staysgreen/notifications";
import pino from "pino";
import type { Mailer } from "@staysgreen/mailer";
import { runCheck } from "./check";
import { processCheck, processReminder } from "./processor";
import { pushExpiryOutcome } from "./push";
import type { EmailSender } from "./notify-email";
import { createTelegramSender, type TelegramSender } from "./notify-telegram";
import { startDigestScheduler } from "./digest";
import { createMaintenanceSubscriberNotifier, createSubscriberNotifier } from "./notify-subscribers";
import { processMaintenanceAnnouncements } from "./maintenance-announcements";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

export const DEFAULT_SCAN_INTERVAL_MS = 5000;
export const MIN_SCAN_INTERVAL_MS = 1000;
export const MAX_SCAN_INTERVAL_MS = 60_000;
export const DEFAULT_BATCH_SIZE = 50;
export const MAX_BATCH_SIZE = 500;

export interface SchedulerConfig {
  /** How often to scan for due monitors, in ms. */
  scanIntervalMs: number;
  /** Max monitors claimed per scan. */
  batchSize: number;
}

function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}: ${JSON.stringify(raw)} (expected an integer between ${min} and ${max})`);
  }
  return value;
}

/**
 * Worker scan tuning from the environment. SCHEDULER_SCAN_INTERVAL_MS trades
 * idle DB polling for check-start latency (default 5s); SCHEDULER_BATCH_SIZE
 * caps concurrent checks per scan (default 50). Invalid values throw so a
 * typo cannot silently starve or flood the worker.
 */
export function loadSchedulerConfig(source: Record<string, string | undefined>): SchedulerConfig {
  return {
    scanIntervalMs: parseBoundedInt(
      source.SCHEDULER_SCAN_INTERVAL_MS,
      DEFAULT_SCAN_INTERVAL_MS,
      MIN_SCAN_INTERVAL_MS,
      MAX_SCAN_INTERVAL_MS,
      "SCHEDULER_SCAN_INTERVAL_MS",
    ),
    batchSize: parseBoundedInt(
      source.SCHEDULER_BATCH_SIZE,
      DEFAULT_BATCH_SIZE,
      1,
      MAX_BATCH_SIZE,
      "SCHEDULER_BATCH_SIZE",
    ),
  };
}

export interface SchedulerOptions {
  db: Db;
  /** How often to scan for due monitors, in ms. */
  scanIntervalMs?: number;
  /** Max monitors claimed per scan. */
  batchSize?: number;
  /** Raw checks older than this are pruned (days). 0 disables pruning. */
  retentionDays?: number;
  /** Audit-log entries older than this are pruned daily (days). 0 disables. Default 90. */
  auditRetentionDays?: number;
  /** MCP tool-call audit rows older than this are pruned daily (days). 0 disables. Default 90. */
  mcpLogRetentionDays?: number;
  /** Rate-limit bucket rows older than this are pruned hourly (hours). 0 disables. Default 24. */
  rateLimitRetentionHours?: number;
  /** Notification delivery rows older than this are pruned daily (days). 0 disables. Default 30. */
  notificationDeliveryRetentionDays?: number;
  /** Injectable delivery-log recorder (tests); defaults to a DB-backed timed recorder. */
  deliveryRecorder?: DeliveryRecorder | null;
  /**
   * Regional probe identity from PROBE_REGION. null/omitted = legacy
   * single-probe scheduling (`claimDueMonitors`, global last_checked_at lock).
   * When set, each region claims every due monitor on its own per-region
   * schedule (`claimDueMonitorsForRegion`) and checks flow through the
   * per-region threshold + consensus path.
   */
  region?: string | null;
  /** Descriptive probe instance id for logs (PROBE_ID/hostname). */
  probeId?: string;
  /** Sends incident e-mails when a monitor has notifyEmail set. */
  emailNotifier?: EmailSender | null;
  /** Sends Telegram messages when a monitor has telegramChatId set. */
  telegramToken?: string | null;
  /** Weekly digest task; null/omitted = disabled (e.g. SMTP not configured). */
  digest?: { mailer: Mailer | null; hourUtc: number } | null;
  /**
   * Public status-page subscriber notifications: the SMTP mailer plus the
   * statuspage app's public base URL (STATUSPAGE_PUBLIC_URL). Without a
   * mailer nothing is sent (one warn); without the base URL e-mails would
   * have no links, so sends are skipped. null/omitted = feature off.
   */
  subscribers?: { mailer: Mailer | null; publicUrlBase: string | null } | null;
  /**
   * Liveness heartbeat written to worker_heartbeats on startup and every scan
   * tick (last-write-wins upsert keyed by workerId). Omitted disables writing.
   */
  heartbeat?: {
    workerId: string;
    startedAt?: Date;
    version?: string | null;
    region?: string | null;
  } | null;
}

export function startScheduler(opts: SchedulerOptions): { stop(): void } {
  const scanIntervalMs = opts.scanIntervalMs ?? 5000;
  const batchSize = opts.batchSize ?? 50;
  const region = opts.region?.trim() || null;
  const retentionDays = opts.retentionDays ?? 14;
  const auditRetentionDays = opts.auditRetentionDays ?? 90;
  const mcpLogRetentionDays = opts.mcpLogRetentionDays ?? 90;
  const rateLimitRetentionHours = opts.rateLimitRetentionHours ?? 24;
  const notificationDeliveryRetentionDays = opts.notificationDeliveryRetentionDays ?? 30;
  const telegramNotifier: TelegramSender | null = opts.telegramToken
    ? createTelegramSender(opts.telegramToken)
    : null;
  const deliveryRecorder =
    opts.deliveryRecorder ??
    createDeliveryRecorder(
      async (entry) => {
        await insertNotificationDelivery(opts.db, entry);
      },
      {
        onError: (err, entry) =>
          logger.warn(
            {
              err: err instanceof Error ? err.message : String(err),
              workspaceId: entry.workspaceId,
              channelId: entry.channelId,
              eventType: entry.eventType,
            },
            "notification delivery recording failed",
          ),
      },
    );
  // One fan-out notifier shared by every check (injected into processCheck).
  const subscriberNotifier = opts.subscribers
    ? createSubscriberNotifier({
        db: opts.db,
        mailer: opts.subscribers.mailer,
        publicUrlBase: opts.subscribers.publicUrlBase,
        logger,
      })
    : null;
  const maintenanceSubscriberNotifier = opts.subscribers
    ? createMaintenanceSubscriberNotifier({
        db: opts.db,
        mailer: opts.subscribers.mailer,
        publicUrlBase: opts.subscribers.publicUrlBase,
        logger,
      })
    : null;
  let running = false;
  const heartbeatStartedAt = opts.heartbeat?.startedAt ?? new Date();

  const writeHeartbeat = async (): Promise<void> => {
    if (!opts.heartbeat) return;
    try {
      await upsertWorkerHeartbeat(opts.db, {
        workerId: opts.heartbeat.workerId,
        startedAt: heartbeatStartedAt,
        lastSeenAt: new Date(),
        version: opts.heartbeat.version ?? null,
        region: opts.heartbeat.region ?? null,
      });
    } catch (err) {
      logger.warn(
        { workerId: opts.heartbeat.workerId, err: err instanceof Error ? err.message : String(err) },
        "worker heartbeat write failed",
      );
    }
  };

  const tick = async (): Promise<void> => {
    // Heartbeat first (and even when a previous scan is still running) so
    // liveness stays fresh while long check batches execute.
    await writeHeartbeat();
    if (running) return; // previous scan still executing
    running = true;
    try {
      const due = region
        ? await claimDueMonitorsForRegion(opts.db, region, batchSize)
        : await claimDueMonitors(opts.db, batchSize);
      // push (heartbeat) monitors are not executed — silence is evaluated
      // against last_pushed_at and flows through the same processCheck path
      // (push monitors remain region-less; the global claim lock ensures only
      // one worker evaluates each late/recovered heartbeat)
      const latePush = await claimLatePushMonitors(opts.db, batchSize);
      // atomically claimed alert reminders (FOR UPDATE SKIP LOCKED; next
      // reminder already advanced / reminders_sent incremented)
      const reminders = await claimDueReminders(opts.db, batchSize);
      const checkDeps = {
        db: opts.db,
        emailNotifier: opts.emailNotifier ?? null,
        // one indexed query per check: active maintenance windows
        maintenanceLookup: (m: (typeof due)[number]) => isMonitorInMaintenance(opts.db, m),
        // relational notification channels, resolved in one joined query
        channelLookup: (m: (typeof due)[number]) =>
          listMonitorNotificationChannels(opts.db, m.id),
        escalationChannelLookup: (m: (typeof due)[number], channelId: string) =>
          getNotificationChannelConfig(opts.db, m.workspaceId, channelId),
        telegramNotifier,
        subscriberNotifier,
        deliveryRecorder,
        isEmailSuppressed: (workspaceId: string, email: string) =>
          isEmailSuppressed(opts.db, workspaceId, email),
        logger,
      };
      await Promise.all([
        ...due.map(async (monitor) => {
          const startedAt = Date.now();
          try {
            const outcome = await processCheck(
              region ? { ...checkDeps, region } : checkDeps,
              monitor,
              runCheck,
            );
            logger.info(
              {
                monitorId: monitor.id,
                target: monitor.target,
                ok: outcome.ok,
                responseTimeMs: outcome.responseTimeMs,
                error: outcome.error ?? undefined,
                durationMs: Date.now() - startedAt,
                ...(region ? { region, probeId: opts.probeId } : {}),
              },
              "check executed",
            );
          } catch (err) {
            logger.error(
              { monitorId: monitor.id, err: err instanceof Error ? err.message : String(err) },
              "check failed",
            );
          }
        }),
        ...latePush.map(async (monitor) => {
          const now = new Date();
          try {
            const outcome = await processCheck(
              checkDeps,
              monitor,
              // synthetic outcome from the monitor row + injected clock — no
              // network I/O for push monitors
              (m) => Promise.resolve(pushExpiryOutcome(m, now)),
            );
            logger.info(
              {
                monitorId: monitor.id,
                kind: "push-expiry",
                ok: outcome.ok,
                error: outcome.error ?? undefined,
              },
              "push expiry evaluated",
            );
          } catch (err) {
            logger.error(
              { monitorId: monitor.id, err: err instanceof Error ? err.message : String(err) },
              "push expiry evaluation failed",
            );
          }
        }),
        ...reminders.map(async (reminder) => {
          try {
            const result = await processReminder(checkDeps, reminder);
            logger.info(
              {
                monitorId: reminder.monitor.id,
                incidentId: reminder.incidentId,
                reminderNumber: reminder.reminderNumber,
                suppressed: result.suppressed,
                escalated: result.escalated,
              },
              "alert reminder processed",
            );
          } catch (err) {
            logger.error(
              {
                monitorId: reminder.monitor.id,
                incidentId: reminder.incidentId,
                err: err instanceof Error ? err.message : String(err),
              },
              "alert reminder failed",
            );
          }
        }),
      ]);
      // Maintenance start/end announcements: idempotent across workers; a
      // failure never affects check execution.
      try {
        const announcements = await processMaintenanceAnnouncements({
          db: opts.db,
          logger,
          onStarted: maintenanceSubscriberNotifier
            ? ({ window, notice }) => maintenanceSubscriberNotifier(window, notice, "started")
            : undefined,
          onEnded: maintenanceSubscriberNotifier
            ? ({ window, notice }) => maintenanceSubscriberNotifier(window, notice, "completed")
            : undefined,
        });
        if (announcements.started > 0 || announcements.ended > 0) {
          logger.info(
            { started: announcements.started, ended: announcements.ended },
            "maintenance announcements processed",
          );
        }
      } catch (err) {
        logger.error(
          { err: err instanceof Error ? err.message : String(err) },
          "maintenance announcement scan failed",
        );
      }
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : String(err) }, "scheduler tick failed");
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), scanIntervalMs);

  // housekeeping: roll up complete hours (every 5 min), prune raw checks (hourly)
  const rollupTimer = setInterval(
    () =>
      void runHourlyRollup(opts.db)
        .then((hours) => {
          if (hours > 0) logger.info({ hours }, "hourly rollup completed");
        })
        .catch((err) => logger.error({ err: String(err) }, "hourly rollup failed")),
    5 * 60_000,
  );
  const retentionTimer = setInterval(
    () =>
      void pruneOldChecks(opts.db, retentionDays)
        .then((deleted) => {
          if (deleted > 0) logger.info({ deleted }, "old checks pruned");
        })
        .catch((err) => logger.error({ err: String(err) }, "check pruning failed")),
    60 * 60_000,
  );
  // rate-limit buckets are tiny and fixed-window; old windows are pruned
  // hourly so the shared limiter table stays bounded.
  const rateLimitTimer =
    rateLimitRetentionHours > 0
      ? setInterval(
          () =>
            void pruneRateLimitBuckets(opts.db, rateLimitRetentionHours)
              .then((deleted) => {
                if (deleted > 0) logger.info({ deleted, retentionHours: rateLimitRetentionHours }, "old rate-limit buckets pruned");
              })
              .catch((err) => logger.error({ err: String(err) }, "rate-limit bucket pruning failed")),
          60 * 60_000,
        )
      : null;
  // audit-log retention: workspace activity entries and auth security events
  // expire after N days (daily)
  const auditTimer =
    auditRetentionDays > 0
      ? setInterval(
          () => {
            void pruneOldAuditLogs(opts.db, auditRetentionDays)
              .then((deleted) => {
                if (deleted > 0) logger.info({ deleted, retentionDays: auditRetentionDays }, "old audit logs pruned");
              })
              .catch((err) => logger.error({ err: String(err) }, "audit log pruning failed"));
            void pruneOldAuthEvents(opts.db, auditRetentionDays)
              .then((deleted) => {
                if (deleted > 0) logger.info({ deleted, retentionDays: auditRetentionDays }, "old auth events pruned");
              })
              .catch((err) => logger.error({ err: String(err) }, "auth event pruning failed"));
          },
          24 * 60 * 60_000,
        )
      : null;
  const mcpLogTimer =
    mcpLogRetentionDays > 0
      ? setInterval(
          () =>
            void pruneOldMcpToolCalls(opts.db, mcpLogRetentionDays)
              .then((deleted) => {
                if (deleted > 0) logger.info({ deleted, retentionDays: mcpLogRetentionDays }, "old MCP tool-call logs pruned");
              })
              .catch((err) => logger.error({ err: String(err) }, "MCP tool-call log pruning failed")),
          24 * 60 * 60_000,
        )
      : null;
  // Worker heartbeats are upserted per worker id; prune rows for workers that
  // disappeared (e.g. recreated containers) so the table stays bounded.
  const heartbeatPruneTimer = opts.heartbeat
    ? setInterval(
        () =>
          void pruneOldWorkerHeartbeats(opts.db)
            .then((deleted) => {
              if (deleted > 0) logger.info({ deleted }, "old worker heartbeats pruned");
            })
            .catch((err) => logger.error({ err: String(err) }, "worker heartbeat pruning failed")),
        24 * 60 * 60_000,
      )
    : null;
  const notificationDeliveryTimer =
    notificationDeliveryRetentionDays > 0
      ? setInterval(
          () =>
            void pruneOldNotificationDeliveries(opts.db, notificationDeliveryRetentionDays)
              .then((deleted) => {
                if (deleted > 0) {
                  logger.info(
                    { deleted, retentionDays: notificationDeliveryRetentionDays },
                    "old notification deliveries pruned",
                  );
                }
              })
              .catch((err) =>
                logger.error({ err: String(err) }, "notification delivery pruning failed"),
              ),
          24 * 60 * 60_000,
        )
      : null;
  // weekly digest scanner (workspace opt-in; a no-op without SMTP)
  const digestScheduler = opts.digest
    ? startDigestScheduler({ db: opts.db, mailer: opts.digest.mailer, hourUtc: opts.digest.hourUtc })
    : null;
  void tick(); // first run immediately

  return {
    stop() {
      clearInterval(timer);
      clearInterval(rollupTimer);
      clearInterval(retentionTimer);
      if (rateLimitTimer) clearInterval(rateLimitTimer);
      if (auditTimer) clearInterval(auditTimer);
      if (mcpLogTimer) clearInterval(mcpLogTimer);
      if (heartbeatPruneTimer) clearInterval(heartbeatPruneTimer);
      if (notificationDeliveryTimer) clearInterval(notificationDeliveryTimer);
      digestScheduler?.stop();
    },
  };
}
