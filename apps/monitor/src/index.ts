/**
 * Bootstrap: connect DB → run scheduler loop.
 */
import { addEmailSuppression, createDb, parseDbPoolMax } from "@staysgreen/db";
import { createMailer, loadMailerConfig } from "@staysgreen/mailer";
import pino from "pino";
import { createEmailSender, loadEmailConfig } from "./notify-email";
import { loadTelegramToken } from "./notify-telegram";
import { loadSchedulerConfig, startScheduler } from "./scheduler";
import { loadWorkerIdentity } from "./heartbeat";
import { loadProbeIdentity } from "./probe";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    logger.error("DATABASE_URL is required");
    process.exit(1);
  }

  const dbPoolMax = parseDbPoolMax(process.env.DB_POOL_MAX);
  const schedulerConfig = loadSchedulerConfig(process.env);
  const { db, pool } = createDb(databaseUrl, { maxPoolSize: dbPoolMax });
  // Same bounds as the API: a bad env value must never prune the whole table.
  const retentionRaw = Number(process.env.CHECKS_RETENTION_DAYS ?? "14");
  const retentionDays =
    Number.isInteger(retentionRaw) && retentionRaw >= 1 && retentionRaw <= 3650
      ? retentionRaw
      : 14;
  const auditRetentionRaw = Number(process.env.AUDIT_LOG_RETENTION_DAYS ?? "90");
  // 0 = disabled; invalid values fall back to the 90-day default
  const auditRetentionDays = Number.isFinite(auditRetentionRaw) && auditRetentionRaw >= 0 ? auditRetentionRaw : 90;
  const mcpLogRetentionRaw = Number(process.env.MCP_LOG_RETENTION_DAYS ?? "90");
  const mcpLogRetentionDays = Number.isFinite(mcpLogRetentionRaw) && mcpLogRetentionRaw >= 0 ? mcpLogRetentionRaw : 90;
  const rateLimitRetentionRaw = Number(process.env.RATE_LIMIT_RETENTION_HOURS ?? "24");
  const rateLimitRetentionHours =
    Number.isFinite(rateLimitRetentionRaw) && rateLimitRetentionRaw >= 0 ? rateLimitRetentionRaw : 24;
  const deliveryRetentionRaw = Number(process.env.NOTIFICATION_DELIVERY_RETENTION_DAYS ?? "30");
  // 0 = disabled; invalid values fall back to the 30-day default
  const notificationDeliveryRetentionDays =
    Number.isFinite(deliveryRetentionRaw) && deliveryRetentionRaw >= 0 ? deliveryRetentionRaw : 30;

  const emailConfig = loadEmailConfig(process.env);
  const emailNotifier = emailConfig
    ? createEmailSender(emailConfig, {
        onHardBounce: async (workspaceId, to) => {
          if (!workspaceId) return;
          await addEmailSuppression(db, { workspaceId, email: to, reason: "hard_bounce", createdBy: null });
          logger.warn({ workspaceId, to }, "recipient auto-suppressed after SMTP hard bounce");
        },
      })
    : null;
  if (emailConfig) logger.info({ host: emailConfig.host }, "e-mail notifications enabled");

  const telegramToken = loadTelegramToken(process.env);
  if (telegramToken) logger.info("telegram notifications enabled");
  else logger.warn("TELEGRAM_BOT_TOKEN not set — Telegram notifications disabled");

  const hourRaw = Number(process.env.DIGEST_HOUR_UTC ?? "9");
  const digestHourUtc = Number.isInteger(hourRaw) && hourRaw >= 0 && hourRaw <= 23 ? hourRaw : 9;
  const digestMailerConfig = loadMailerConfig(process.env);
  const digestMailer = digestMailerConfig ? createMailer(digestMailerConfig) : null;

  // Public status-page subscriber e-mails reuse the same SMTP mailer as the
  // digest; links are built from the statuspage app's public base URL (same
  // one the RSS feed uses). Unset mailer/URL → sends skipped with a warn
  // (subscriptions themselves are still accepted by the API).
  const statuspagePublicUrl = process.env.STATUSPAGE_PUBLIC_URL ?? null;
  if (digestMailer) {
    logger.info({ hourUtc: digestHourUtc }, "weekly digest + status page subscriber e-mails enabled");
    if (!statuspagePublicUrl) {
      logger.warn(
        "STATUSPAGE_PUBLIC_URL not set — subscriber incident e-mails will be skipped (no clickable links)",
      );
    }
  } else {
    logger.warn(
      "SMTP_HOST not set — weekly digest + status page subscriber e-mails disabled (subscriptions still accepted/confirmed)",
    );
  }

  const worker = loadWorkerIdentity(process.env);
  // Optional regional probe identity (PROBE_REGION, or PROBE_ID fallback);
  // unset = legacy single-probe mode (unchanged scheduling/alerting). Invalid
  // PROBE_REGION fails fast with a clear error.
  const probe = loadProbeIdentity(process.env);
  if (probe.region) {
    logger.info({ region: probe.region, probeId: probe.probeId }, "regional probe mode enabled");
  }
  const scheduler = startScheduler({
    db,
    region: probe.region,
    probeId: probe.probeId,
    scanIntervalMs: schedulerConfig.scanIntervalMs,
    batchSize: schedulerConfig.batchSize,
    retentionDays,
    auditRetentionDays,
    mcpLogRetentionDays,
    rateLimitRetentionHours,
    notificationDeliveryRetentionDays,
    emailNotifier,
    telegramToken,
    digest: { mailer: digestMailer, hourUtc: digestHourUtc },
    subscribers: { mailer: digestMailer, publicUrlBase: statuspagePublicUrl },
    heartbeat: { ...worker, region: worker.region ?? probe.region },
  });
  logger.info(
    {
      scanIntervalMs: schedulerConfig.scanIntervalMs,
      batchSize: schedulerConfig.batchSize,
      dbPoolMax,
      workerId: worker.workerId,
      version: worker.version,
      region: worker.region ?? probe.region,
      probeId: probe.probeId,
      mode: probe.region ? "regional" : "legacy",
    },
    "monitor worker started (db-driven scheduler)",
  );

  const shutdown = async (): Promise<void> => {
    logger.info("shutting down worker");
    scheduler.stop();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  logger.error(err, "failed to start monitor worker");
  process.exit(1);
});
