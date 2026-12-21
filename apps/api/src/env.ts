import { loadR2Config, type R2Config } from "./storage";
import type { OAuthConfig } from "./oauth";
import { loadMcpConfig, type McpConfig } from "./mcp/config";
import { parseDbPoolMax } from "@staysgreen/db";

export interface Env {
  port: number;
  databaseUrl: string;
  /** Max PostgreSQL connections in this process's pool (DB_POOL_MAX, default 10). */
  dbPoolMax: number;
  redisUrl: string | null;
  jwtSecret: string;
  logLevel: "trace" | "debug" | "info" | "warn" | "error";
  /** Cloudflare R2 config for status page branding uploads; null = disabled. */
  r2: R2Config | null;
  /** Telegram bot token; null = Telegram notifications off (worker-side too). */
  telegramBotToken: string | null;
  /** OAuth login config; github = null when the feature is off (self-host default). */
  oauth: OAuthConfig;
  /** Raw check retention for workspaces without an explicit override. */
  retentionDefaultDays: number;
  /** MCP server / OAuth authorization server configuration (opt-in). */
  mcp: McpConfig;
}

/** Same env var as the worker; invalid values fall back to 14 days. */
function loadRetentionDefaultDays(source: Record<string, string | undefined>): number {
  const raw = Number(source.CHECKS_RETENTION_DAYS ?? "14");
  return Number.isInteger(raw) && raw >= 1 && raw <= 3650 ? raw : 14;
}

export function loadEnv(source: Record<string, string | undefined>): Env {
  const databaseUrl = source.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required. Set it in .env or the environment, e.g. postgres://monitoring:monitoring@localhost:5432/monitoring",
    );
  }

  const jwtSecret = source.JWT_SECRET;
  if (!jwtSecret) {
    throw new Error("JWT_SECRET is required (e.g. `openssl rand -hex 32`)");
  }
  if (jwtSecret.length < 16) {
    throw new Error("JWT_SECRET must be at least 16 characters");
  }

  const port = Number(source.PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: ${source.PORT ?? "(unset)"}`);
  }

  const logLevelRaw = source.LOG_LEVEL ?? "info";
  const logLevels = ["trace", "debug", "info", "warn", "error"] as const;
  if (!logLevels.includes(logLevelRaw as (typeof logLevels)[number])) {
    throw new Error(`Invalid LOG_LEVEL: ${logLevelRaw}. Expected one of ${logLevels.join(", ")}`);
  }

  const oauth = loadOAuthConfig(source, port);
  return {
    port,
    databaseUrl,
    dbPoolMax: parseDbPoolMax(source.DB_POOL_MAX),
    jwtSecret,
    redisUrl: source.REDIS_URL ?? null,
    logLevel: logLevelRaw as Env["logLevel"],
    r2: loadR2Config(source),
    telegramBotToken: source.TELEGRAM_BOT_TOKEN ?? null,
    oauth,
    retentionDefaultDays: loadRetentionDefaultDays(source),
    mcp: loadMcpConfig(source, { dashboardUrl: oauth.dashboardUrl }),
  };
}

/**
 * OAuth login is opt-in: both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must
 * be set (all-or-nothing, like R2), otherwise the feature stays off.
 */
function loadOAuthConfig(source: Record<string, string | undefined>, port: number): OAuthConfig {
  const clientId = source.GITHUB_CLIENT_ID;
  const clientSecret = source.GITHUB_CLIENT_SECRET;
  return {
    github: clientId && clientSecret ? { clientId, clientSecret } : null,
    // public base of this API; GitHub needs an absolute, browser-reachable
    // callback URL registered in the OAuth app settings
    redirectBase: (source.OAUTH_REDIRECT_BASE ?? `http://localhost:${port}`).replace(/\/+$/, ""),
    dashboardUrl: (source.DASHBOARD_URL ?? "http://localhost:3001").replace(/\/+$/, ""),
  };
}
