import { loadR2Config, type R2Config } from "./storage";
import type { OAuthConfig } from "./oauth";
import { loadMcpConfig, type McpConfig } from "./mcp/config";
import { parseDbPoolMax } from "@staysgreen/db";
import type { RateLimitConfig } from "./rate-limit";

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
  /** No fresh worker heartbeat for longer than this → stale (default 120s). */
  workerStaleSeconds: number;
  /** How often the API evaluates worker liveness and self-monitoring alerts (default 30s). */
  systemHealthIntervalSeconds: number;
  /** MCP server / OAuth authorization server configuration (opt-in). */
  mcp: McpConfig;
  /** Shared PostgreSQL rate-limit and login brute-force policy. */
  rateLimit: RateLimitConfig;
  /** Trust X-Forwarded-* from a reverse proxy (default true for compatibility). */
  trustProxy: boolean;
  /** Number of trusted proxy hops counted from the right of X-Forwarded-For. */
  trustProxyHops: number;
  /** HSTS max-age emitted on HTTPS responses; 0 disables the header. */
  hstsMaxAgeSeconds: number;
  hstsIncludeSubDomains: boolean;
}

/** Same env var as the worker; invalid values fall back to 14 days. */
function loadRetentionDefaultDays(source: Record<string, string | undefined>): number {
  const raw = Number(source.CHECKS_RETENTION_DAYS ?? "14");
  return Number.isInteger(raw) && raw >= 1 && raw <= 3650 ? raw : 14;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function parseIntInRange(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function loadRateLimitConfig(source: Record<string, string | undefined>): RateLimitConfig {
  return {
    subscribePerMinute: parseIntInRange(source.RATE_LIMIT_SUBSCRIBE_PER_MINUTE, 10, 1, 10_000),
    publicPerMinute: parseIntInRange(source.RATE_LIMIT_PUBLIC_PER_MINUTE, 600, 1, 100_000),
    authPerMinute: parseIntInRange(source.RATE_LIMIT_AUTH_PER_MINUTE, 30, 1, 10_000),
    loginMaxFailures: parseIntInRange(source.LOGIN_MAX_FAILURES, 5, 1, 100),
    loginEmailMaxFailures: parseIntInRange(source.LOGIN_EMAIL_MAX_FAILURES, 20, 1, 1000),
    loginIpMaxFailures: parseIntInRange(source.LOGIN_IP_MAX_FAILURES, 30, 1, 1000),
    loginWindowSeconds: parseIntInRange(source.LOGIN_FAILURE_WINDOW_MINUTES, 15, 1, 1440) * 60,
  };
}

/** WORKER_STALE_SECONDS: invalid values fall back to 120 seconds. */
function loadWorkerStaleSeconds(source: Record<string, string | undefined>): number {
  const raw = Number(source.WORKER_STALE_SECONDS ?? "120");
  return Number.isInteger(raw) && raw >= 1 && raw <= 86_400 ? raw : 120;
}

/** SYSTEM_HEALTH_CHECK_INTERVAL_SECONDS: invalid values fall back to 30 seconds. */
function loadSystemHealthIntervalSeconds(source: Record<string, string | undefined>): number {
  const raw = Number(source.SYSTEM_HEALTH_CHECK_INTERVAL_SECONDS ?? "30");
  return Number.isInteger(raw) && raw >= 1 && raw <= 3_600 ? raw : 30;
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
    workerStaleSeconds: loadWorkerStaleSeconds(source),
    systemHealthIntervalSeconds: loadSystemHealthIntervalSeconds(source),
    mcp: loadMcpConfig(source, { dashboardUrl: oauth.dashboardUrl }),
    rateLimit: loadRateLimitConfig(source),
    trustProxy: parseBool(source.TRUST_PROXY, true),
    trustProxyHops: parseIntInRange(source.TRUST_PROXY_HOPS, 1, 1, 10),
    hstsMaxAgeSeconds: parseIntInRange(source.HSTS_MAX_AGE_SECONDS, 15_552_000, 0, 63_072_000),
    hstsIncludeSubDomains: parseBool(source.HSTS_INCLUDE_SUBDOMAINS, true),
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
