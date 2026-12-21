/**
 * Bootstrap: env → DB → migrations → serve.
 * Check scheduling lives in the worker (apps/monitor) with a DB-driven
 * scheduler — the API stays a plain HTTP service.
 */
import { serve } from "@hono/node-server";
import { backfillLegacyNotificationChannels, createDb, migrateDb, type Database } from "@staysgreen/db";
import type { Mailer } from "@staysgreen/mailer";
import { createMailer, loadMailerConfig } from "@staysgreen/mailer";
import Redis from "ioredis";
import pino from "pino";
import { createApp } from "./app";
import { loadEnv } from "./env";
import { createR2Storage } from "./storage";
import { loadAppExtensions } from "./extensions";
import { createRepositories } from "./repositories";
import { startSystemMonitor } from "./system-monitor";

async function main(): Promise<void> {
  const env = loadEnv(process.env);
  const logger = pino({ level: env.logLevel });

  const { db, pool } = createDb(env.databaseUrl, { maxPoolSize: env.dbPoolMax });
  const startedAt = Date.now();
  await migrateDb(db);
  logger.info({ migrationsMs: Date.now() - startedAt }, "database migrations applied");

  // Best-effort migration of legacy per-monitor flat notification fields into
  // relational channels ("Legacy e-mail", …). Idempotent; only runs cleanly
  // when a workspace agrees on one value per type — legacy fields keep
  // working in the send path either way, so nothing is lost.
  try {
    const backfilled = await backfillLegacyNotificationChannels(db);
    if (backfilled > 0) logger.info({ channels: backfilled }, "legacy notification fields migrated to channels");
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      "legacy notification channel backfill failed (flat fields keep working)",
    );
  }

  const database: Database = { db, pool };
  const repos = createRepositories(db);
  const extensions = await loadAppExtensions({
    db: database,
    repos,
    env,
    logger,
  });
  if ((extensions.mcp?.length ?? 0) > 0) {
    logger.info({ extensions: extensions.mcp?.map((e) => e.name) }, "MCP extensions loaded");
  }

  // optional redis ping for /ready (used by future notifications/scale-out)
  let redisPing: (() => Promise<boolean>) | null = null;
  let redis: Redis | null = null;
  if (env.redisUrl) {
    redis = new Redis(env.redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 });
    redisPing = async () => (await redis!.ping()) === "PONG";
  } else {
    logger.warn("REDIS_URL not set — /ready will report redis as disabled");
  }

  let mailer: Mailer | null = null;
  const mailerConfig = loadMailerConfig(process.env);
  if (mailerConfig) {
    mailer = createMailer(mailerConfig);
    logger.info({ host: mailerConfig.host }, "workspace invite e-mails enabled");
  } else {
    // Subscriptions are still accepted (they confirm); only outbound e-mail is skipped.
    logger.warn("SMTP_HOST not set — subscriber confirmation/status-update e-mails disabled (subscriptions still accepted)");
  }

  const app = createApp({
    db: database,
    repos,
    jwtSecret: env.jwtSecret,
    redisPing,
    mailer,
    storage: env.r2 ? createR2Storage(env.r2) : null,
    r2Config: env.r2,
    telegramBotToken: env.telegramBotToken,
    oauth: env.oauth,
    statuspagePublicUrl: process.env.STATUSPAGE_PUBLIC_URL ?? null,
    retentionDefaultDays: env.retentionDefaultDays,
    workerStaleSeconds: env.workerStaleSeconds,
    mcpConfig: env.mcp,
    extensions,
    rateLimit: env.rateLimit,
    trustProxy: env.trustProxy,
    trustProxyHops: env.trustProxyHops,
    hstsMaxAgeSeconds: env.hstsMaxAgeSeconds,
    hstsIncludeSubDomains: env.hstsIncludeSubDomains,
  });
  if (env.mcp.enabled) {
    logger.info({ publicUrl: env.mcp.publicUrl }, "MCP endpoint enabled");
  } else {
    logger.info("MCP disabled (set MCP_ENABLED=true and MCP_PUBLIC_URL to enable)");
  }
  if (env.oauth.github) {
    logger.info("github oauth login enabled");
  } else {
    logger.warn("GITHUB_CLIENT_ID/SECRET not set — OAuth login disabled");
  }
  if (env.telegramBotToken) {
    logger.info("telegram notifications available");
  } else {
    logger.warn("TELEGRAM_BOT_TOKEN not set — Telegram notifications disabled");
  }
  if (env.r2) {
    logger.info("r2 logo uploads enabled");
  } else {
    logger.warn("R2_* not set — status page logo uploads disabled");
  }
  if (process.env.STATUSPAGE_PUBLIC_URL) {
    logger.info("status page feed/page links are absolute (STATUSPAGE_PUBLIC_URL set)");
  } else {
    logger.warn("STATUSPAGE_PUBLIC_URL not set — status page feed/page links will be relative");
  }

  // Meta-monitoring: detect a stale monitor worker, notify workspace
  // owners/admins once per transition (in-app + e-mail if SMTP is configured),
  // and notify recovery. State is persisted so restarts/instances don't storm.
  const systemMonitor = startSystemMonitor({
    repos,
    mailer,
    staleThresholdSeconds: env.workerStaleSeconds,
    intervalMs: env.systemHealthIntervalSeconds * 1000,
    dashboardUrl: env.oauth.dashboardUrl,
    logger,
  });
  logger.info(
    {
      workerStaleSeconds: env.workerStaleSeconds,
      systemHealthIntervalSeconds: env.systemHealthIntervalSeconds,
    },
    "worker health self-monitoring enabled",
  );

  const server = serve({ fetch: app.fetch, port: env.port }, (info) => {
    logger.info({ port: info.port }, "api listening");
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, "shutting down");
    systemMonitor.stop();
    server.close();
    if (redis) redis.disconnect();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  pino({ level: "error" }).error(err, "failed to start api");
  process.exit(1);
});
