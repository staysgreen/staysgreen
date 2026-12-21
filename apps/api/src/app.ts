import { sql } from "drizzle-orm";
import { Hono } from "hono";
import type {
  Database,
  Monitor,
  NotificationChannel,
  PublicMonitorStatus,
  StatusPage,
  User,
  Workspace,
} from "@staysgreen/db";
import {
  backfillLegacyNotificationChannels,
  confirmationWindowMs,
  isRegionFresh,
  isWindowActive,
  listMaintenanceOccurrences,
  parseAnalyticsRange,
  snoozedUntilFrom,
} from "@staysgreen/db";
import { getPublicMonitorStatus } from "@staysgreen/db";
import type { Mailer } from "@staysgreen/mailer";
import { channelTestEmailMessage, sendEmail } from "@staysgreen/mailer";
import {
  DEFAULT_STATUS_PAGE_THEME,
  DEFAULT_STATUS_PAGE_THEME_MODE,
} from "@staysgreen/status-page-themes/registry";
import {
  SIGNATURE_HEADER,
  buildTestDeliveryPayload,
  createDeliveryRecorder,
  deliverWithRetry,
  sanitizeDeliveryRecord,
  sendGotifyTest,
  sendNtfyTest,
  sendPagerDutyTest,
  sendTeamsTest,
  testDiscordPayload,
  testWebhookPayload,
  webhookSignatureHeader,
  type NotificationDeliveryPayload,
} from "@staysgreen/notifications";
import { createChannelSender, type ChannelSendResult } from "./channel-sender";
import {
  INTERNAL_SECRETS_HEADER,
  isRedactedChannelValue,
  redactChannelSecrets,
  verifyInternalSecretsHeader,
} from "./channel-secrets";
import {
  hashPassword,
  signSession,
  verifyPassword,
  verifySessionDetails,
} from "./auth";
import { audit, auditAccountEvent } from "./audit";
import {
  RECOVERY_CODE_LENGTH,
  TWO_FACTOR_CHALLENGE_TTL_SECONDS,
  TWO_FACTOR_MAX_ATTEMPTS,
  generateTwoFactorChallengeToken,
  hasTwoFactorEnabled,
  hashRecoveryCode,
  hashTwoFactorChallengeToken,
  isTotpCodeFormat,
  normalizeRecoveryCode,
  verifyTotp,
} from "./two-factor";
import { notify } from "./notify";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_TTL_SECONDS,
  authorizeEntryPoint,
  buildAuthorizeUrl,
  createState,
  exchangeCode,
  fetchGithubAccount,
  githubEnabled,
  verifyState,
  type OAuthConfig,
} from "./oauth";
import {
  checkDomainOwnership,
  defaultResolver,
  generateVerificationToken,
  normalizeDomain,
} from "./domains";
import { canManage, canWrite } from "./roles";
import { createRepositories, type Repos } from "./repositories";
import {
  apiTokenRouteAccess,
  authenticateApiToken,
  isApiTokenBearer,
  missingTokenScopes,
  tokenHasScopes,
  workspaceIdFromPath,
} from "./api-tokens";
import { createApiTokenRoutes } from "./api-token-routes";
import { loadOpenApiSpec } from "./openapi";
import {
  ATOM_CONTENT_TYPE,
  FEED_LIMIT,
  RSS_CONTENT_TYPE,
  buildStatusFeedAtom,
  buildStatusFeedRss,
  feedHeaders,
  type FeedInput,
} from "./rss";
import {
  applyMonitorNameOverrides,
  buildMonitorOverrideMap,
  deriveGroupStatus,
  effectiveMonitorName,
} from "./status-projection";
import {
  aggregateBadgeStatus,
  averageUptime,
  badgeUptimePercent,
  buildStatusBadgeSvg,
  parseBadgeStyle,
  parseBadgeUptime,
  type BadgeUptime,
} from "./badge";
import { createWorkspaceRoutes } from "./workspace-routes";
import { createWorkspaceConfigRoutes } from "./workspace-config-routes";
import { createSubscriberRoutes } from "./subscriber-routes";
import { createEmailRoutes, createEmailSuppressionRoutes } from "./email-routes";
import type { RetentionPolicy } from "./retention-policy";
import type { McpConfig } from "./mcp/config";
import type { AppExtensions } from "./mcp/extension";
import { createMcpModule } from "./mcp/server";
import { createAccountRoutes } from "./account-routes";
import { createPublicAccountRoutes } from "./account-security-routes";
import { sendVerificationEmail } from "./account-security";
import { createSystemRoutes } from "./system-routes";
import {
  createMaintenanceWindowSchema,
  createMonitorSchema,
  createNotificationChannelSchema,
  createStatusPageDomainSchema,
  createStatusPageGroupSchema,
  createStatusPageSchema,
  importMonitorsSchema,
  loginSchema,
  registerSchema,
  reorderStatusPageGroupsSchema,
  twoFactorVerifySchema,
  snoozeMonitorSchema,
  updateMaintenanceWindowSchema,
  updateMonitorSchema,
  updateIncidentSchema,
  createIncidentUpdateSchema,
  listNotificationDeliveriesQuerySchema,
  notificationDeliveryPayloadSchema,
  createIncidentTemplateSchema,
  updateIncidentTemplateSchema,
  updateNotificationChannelSchema,
  updateStatusPageGroupSchema,
  updateStatusPageSchema,
  bulkMonitorActionSchema,
  subscribeSchema,
} from "./validation";
import { buildExportPayload, summarizeIssues } from "./monitor-transfer";
import { normalizePushEvent } from "@staysgreen/schedule";
import { STARTER_INCIDENT_TEMPLATES } from "./incident-templates";
import { keyFromUrl, logoKey, publicUrlFor, type FileStorage, type R2Config } from "./storage";
import {
  publicPageUrl,
  sendSubscriptionConfirmation,
  subscribeEmailMessage,
  subscriptionUrl,
} from "./subscriptions";
import {
  createFixedWindowRateLimiter,
  createRepoRateLimitStore,
  DEFAULT_RATE_LIMIT_CONFIG,
  type AppRateLimiters,
  type RateLimitConfig,
  type RateLimiter,
} from "./rate-limit";
import { createLoginThrottle, type LoginThrottle } from "./auth-throttle";
import { recordAuthEvent, type AuthEventName } from "./auth-events";
import { isHttpsRequest, resolveClientIp } from "./client-ip";
import { buildSecurityHeaders } from "./security-headers";
import { getConnInfo } from "@hono/node-server/conninfo";
import pino from "pino";

/** Route-level logger (public endpoints have no injected logger). */
const routeLogger = pino({ level: process.env.LOG_LEVEL ?? "info" });

/** Max accepted logo upload size. */
const LOGO_MAX_BYTES = 2 * 1024 * 1024;

/** Supported `window` values for GET /v1/monitors/:id/checks, in ms. */
const CHECK_WINDOWS: Record<string, number> = {
  "1h": 3_600_000,
  "24h": 86_400_000,
  "7d": 604_800_000,
};
/** History window served to public status pages (daily buckets). */
const HISTORY_DAYS = 90;
/** Incidents per page on the public history endpoint. */
const HISTORY_PAGE_SIZE = 10;

/** UUID shape guard for public incident-id routes (no driver errors on garbage). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Adds the explicit public/private visibility marker to incident payloads.
 * `postmortemPublishedAt` remains the source of truth in the database: a
 * non-null timestamp means the postmortem is public.
 */
function incidentWithVisibility<T extends { postmortemPublishedAt: Date | null }>(incident: T) {
  return {
    ...incident,
    postmortemVisibility: incident.postmortemPublishedAt ? ("public" as const) : ("private" as const),
  };
}

export interface AppDeps {
  db: Database;
  jwtSecret: string;
  /** Redis ping for /ready; null when REDIS_URL is not configured. */
  redisPing?: (() => Promise<boolean>) | null;
  repos?: Repos;
  publicStatus?: (monitorId: string) => Promise<PublicMonitorStatus>;
  /** DNS resolver for domain verification (injectable in tests). */
  dnsResolver?: typeof defaultResolver;
  /** Optional SMTP mailer (workspace invites). */
  mailer?: Mailer | null;
  /** File storage (Cloudflare R2) for status page logos; null = uploads disabled. */
  storage?: FileStorage | null;
  /** R2 config used to build public logo URLs; null = files proxied through the API. */
  r2Config?: R2Config | null;
  /** Telegram bot token; when set the dashboard shows Telegram as available. */
  telegramBotToken?: string | null;
  /**
   * Sends a test message through a channel (POST .../test). Injectable in
   * tests; defaults to the shared senders in @staysgreen/notifications
   * (Slack/Telegram webhook POSTs) and the workspace-invite mailer (e-mail).
   */
  channelTestSender?: (channel: NotificationChannel) => Promise<{ ok: boolean; error?: string }>;
  /**
   * Sends a test/incident payload through a channel (POST .../test and manual
   * delivery retry). Injectable in tests; defaults to the shared senders in
   * @staysgreen/notifications + the optional SMTP mailer.
   */
  channelSender?: (
    channel: NotificationChannel,
    payload: NotificationDeliveryPayload,
  ) => Promise<ChannelSendResult>;
  /** Minimum milliseconds between manual retries of the same delivery (default 30s). */
  retryCooldownMs?: number;
  /** OAuth login config; github = null keeps the feature off (self-host default). */
  oauth?: OAuthConfig;
  /** Absolute base URL of the statuspage app (STATUSPAGE_PUBLIC_URL); null = relative self-links. */
  statuspagePublicUrl?: string | null;
  /** Shared rate-limit policy (defaults match the documented env defaults). */
  rateLimit?: RateLimitConfig;
  /** Per-route-class limiter overrides (tests inject fakes; defaults use PostgreSQL). */
  rateLimiters?: Partial<AppRateLimiters>;
  /** Legacy shorthand for `rateLimiters.subscribe` (subscribe endpoint only). */
  rateLimiter?: RateLimiter;
  /** Login brute-force throttle override (tests). Defaults to shared PostgreSQL buckets. */
  loginThrottle?: LoginThrottle;
  /** Trust X-Forwarded-* headers (default true; set false when directly exposed). */
  trustProxy?: boolean;
  /** Proxy hops counted from the right of X-Forwarded-For (default 1). */
  trustProxyHops?: number;
  /** HSTS max-age in seconds on HTTPS responses; 0 disables (default 180 days). */
  hstsMaxAgeSeconds?: number;
  hstsIncludeSubDomains?: boolean;
  /** Resend-confirmation throttler; injectable in tests (defaults to 3 / 10 min / subscriber). */
  resendLimiter?: RateLimiter;
  /** Optional deployment policy that can lock workspace retention. */
  retentionPolicy?: RetentionPolicy | null;
  /** Fallback retention for workspaces without an explicit override (days). */
  retentionDefaultDays?: number;
  /** No fresh worker heartbeat for longer than this → stale (WORKER_STALE_SECONDS, default 120). */
  workerStaleSeconds?: number;
  /** MCP configuration; omitted/disabled keeps every MCP route absent (404). */
  mcpConfig?: McpConfig | null;
  /** Deployment extensions (empty for self-host; cloud injects its own). */
  extensions?: AppExtensions | null;
}

export interface AppEnv {
  Variables: {
    userId: string;
    workspaceId: string;
    role: string;
    /** "session" = login JWT (dashboard/login); "api_token" = REST PAT. */
    authType?: "session" | "api_token";
    /** Set only for JWT sessions that carry a `sid` (revocable sessions). */
    sessionId?: string;
    /** REST PAT context (only present when authType === "api_token"). */
    apiTokenId?: string;
    apiTokenScopes?: string[];
    /** Workspace pin of the REST PAT; null/undefined = multi-workspace token. */
    tokenWorkspaceId?: string | null;
  };
}

/** Login session lifetime; kept in sync with the dashboard cookie (7 days). */
const SESSION_TTL_SECONDS = 7 * 24 * 3600;

/**
 * Valid-shaped scrypt hash verified against when the account is unknown (or
 * OAuth-only) so login timing does not reveal whether an e-mail exists.
 */
const DUMMY_PASSWORD_HASH = `scrypt$${"0".repeat(32)}$${"0".repeat(128)}`;

/**
 * Default test-send implementation, shared with the worker's incident
 * senders: Slack/Telegram go through deliverWithRetry (timeout + one
 * delayed retry), e-mail through the optional SMTP mailer. Missing
 * configuration (TELEGRAM_BOT_TOKEN / SMTP_HOST) surfaces as a clear error
 * string the dashboard can render.
 */
export function createChannelTestSender(
  mailer: Mailer | null,
  telegramBotToken: string | null | undefined,
): (channel: NotificationChannel) => Promise<{ ok: boolean; error?: string }> {
  return async (channel) => {
    if (channel.type === "slack") {
      const url = channel.slackWebhookUrl;
      if (!url) return { ok: false, error: "missing_config" };
      const ok = await deliverWithRetry(url, {
        text: `✅ Test notification from monitoring — channel "${channel.name}" is working.`,
      });
      return ok ? { ok: true } : { ok: false, error: "delivery_failed" };
    }
    if (channel.type === "telegram") {
      const token = telegramBotToken?.trim();
      if (!token) return { ok: false, error: "telegram_not_configured" };
      if (!channel.telegramChatId) return { ok: false, error: "missing_config" };
      const ok = await deliverWithRetry(`https://api.telegram.org/bot${token}/sendMessage`, {
        chat_id: channel.telegramChatId,
        text: `✅ Test notification from monitoring — channel "${channel.name}" is working.`,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      });
      return ok ? { ok: true } : { ok: false, error: "delivery_failed" };
    }
    if (channel.type === "webhook") {
      // Generic JSON endpoint, optionally HMAC-signed with the channel secret
      // (same signature the worker sends for real incidents).
      if (!channel.webhookUrl) return { ok: false, error: "missing_config" };
      const payload = testWebhookPayload(channel.name);
      const headers: Record<string, string> = {};
      if (channel.webhookSecret) {
        headers[SIGNATURE_HEADER] = webhookSignatureHeader(payload, channel.webhookSecret);
      }
      const ok = await deliverWithRetry(channel.webhookUrl, payload, { headers });
      return ok ? { ok: true } : { ok: false, error: "delivery_failed" };
    }
    if (channel.type === "discord") {
      if (!channel.discordWebhookUrl) return { ok: false, error: "missing_config" };
      const ok = await deliverWithRetry(
        channel.discordWebhookUrl,
        testDiscordPayload(channel.name),
      );
      return ok ? { ok: true } : { ok: false, error: "delivery_failed" };
    }
    if (channel.type === "ntfy") {
      if (!channel.ntfyServerUrl || !channel.ntfyTopic) return { ok: false, error: "missing_config" };
      const ok = await sendNtfyTest(
        {
          serverUrl: channel.ntfyServerUrl,
          topic: channel.ntfyTopic,
          token: channel.ntfyToken,
          priority: channel.ntfyPriority,
          tags: channel.ntfyTags,
        },
        channel.name,
      );
      return ok ? { ok: true } : { ok: false, error: "delivery_failed" };
    }
    if (channel.type === "gotify") {
      if (!channel.gotifyServerUrl || !channel.gotifyAppToken) return { ok: false, error: "missing_config" };
      const ok = await sendGotifyTest(
        {
          serverUrl: channel.gotifyServerUrl,
          appToken: channel.gotifyAppToken,
          priority: channel.gotifyPriority,
        },
        channel.name,
      );
      return ok ? { ok: true } : { ok: false, error: "delivery_failed" };
    }
    if (channel.type === "teams") {
      if (!channel.teamsWebhookUrl) return { ok: false, error: "missing_config" };
      const ok = await sendTeamsTest(channel.teamsWebhookUrl, channel.name);
      return ok ? { ok: true } : { ok: false, error: "delivery_failed" };
    }
    if (channel.type === "pagerduty") {
      if (!channel.pagerdutyRoutingKey) return { ok: false, error: "missing_config" };
      const ok = await sendPagerDutyTest({ routingKey: channel.pagerdutyRoutingKey }, channel.name);
      return ok ? { ok: true } : { ok: false, error: "delivery_failed" };
    }
    // email
    const to = channel.emailTo;
    if (!to) return { ok: false, error: "missing_config" };
    if (!mailer) return { ok: false, error: "smtp_not_configured" };
    const result = await sendEmail(mailer, to, channelTestEmailMessage(channel.name));
    return result.ok ? { ok: true } : { ok: false, error: "delivery_failed" };
  };
}

/**
 * Annotates monitors with isInMaintenance using one query for the workspace's
 * windows + the pure isWindowActive evaluator (route handlers stay drizzle-free).
 */
async function annotateMaintenance<T extends Monitor>(
  workspaceId: string,
  list: T[],
  repos: Repos,
): Promise<Array<T & { isInMaintenance: boolean }>> {
  const windows = await repos.listMaintenanceWindows(workspaceId);
  if (windows.length === 0) return list.map((m) => ({ ...m, isInMaintenance: false }));
  const now = new Date();
  return list.map((m) => ({ ...m, isInMaintenance: windows.some((w) => isWindowActive(w, m.id, now)) }));
}

/** Annotates monitor list responses with their linked channel ids (one query). */
async function annotateChannels<T extends Monitor>(
  workspaceId: string,
  list: T[],
  repos: Repos,
): Promise<Array<T & { notificationChannelIds: string[] }>> {
  const map = await repos.listMonitorNotificationChannelMap(workspaceId);
  return list.map((m) => ({ ...m, notificationChannelIds: map.get(m.id) ?? [] }));
}

/** Single-monitor variant of annotateChannels. */
async function withChannelIds<T extends Monitor>(
  monitor: T,
  repos: Repos,
): Promise<T & { notificationChannelIds: string[] }> {
  return { ...monitor, notificationChannelIds: await repos.listMonitorNotificationChannelIds(monitor.id) };
}

/**
 * Hides the push token from roles that cannot write: viewers may inspect a
 * monitor, but the push URL is a write credential (anyone holding it can
 * flip the monitor's state) — so it only ever reaches canWrite roles.
 */
function sanitizePushToken(monitor: Monitor, c: Context<AppEnv>): Monitor {
  if (!canWrite(c.get("role"))) return { ...monitor, pushToken: null };
  // A read-only PAT must not receive a write credential: only tokens with the
  // monitors:write scope see the push token (JWT sessions are unchanged).
  const scopes = c.get("apiTokenScopes");
  if (scopes && !tokenHasScopes(scopes, ["monitors:write"])) {
    return { ...monitor, pushToken: null };
  }
  return monitor;
}

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const repos = deps.repos ?? createRepositories(deps.db.db);
  const redisPing = deps.redisPing ?? null;
  const mailer = deps.mailer ?? null;
  const storage = deps.storage ?? null;
  const rateLimitConfig: RateLimitConfig = deps.rateLimit ?? DEFAULT_RATE_LIMIT_CONFIG;
  const trustProxy = deps.trustProxy ?? true;
  const trustProxyHops = deps.trustProxyHops ?? 1;
  const hstsMaxAgeSeconds = deps.hstsMaxAgeSeconds ?? 15_552_000;
  const hstsIncludeSubDomains = deps.hstsIncludeSubDomains ?? true;
  const rateLimitStore = createRepoRateLimitStore(repos);
  // All limiters share the PostgreSQL-backed fixed-window store, so limits
  // are enforced consistently across multiple API replicas.
  const subscribeLimiter =
    deps.rateLimiter ??
    deps.rateLimiters?.subscribe ??
    createFixedWindowRateLimiter({
      limit: rateLimitConfig.subscribePerMinute,
      windowSeconds: 60,
      prefix: "rl:subscribe",
      store: rateLimitStore,
    });
  const publicLimiter =
    deps.rateLimiters?.public ??
    createFixedWindowRateLimiter({
      limit: rateLimitConfig.publicPerMinute,
      windowSeconds: 60,
      prefix: "rl:public",
      store: rateLimitStore,
    });
  const authLimiter =
    deps.rateLimiters?.auth ??
    createFixedWindowRateLimiter({
      limit: rateLimitConfig.authPerMinute,
      windowSeconds: 60,
      prefix: "rl:auth",
      store: rateLimitStore,
    });
  const resendLimiter =
    deps.resendLimiter ??
    createFixedWindowRateLimiter({
      limit: 3,
      windowSeconds: 10 * 60,
      prefix: "rl:resend",
      store: rateLimitStore,
    });
  const loginThrottle =
    deps.loginThrottle ??
    createLoginThrottle(rateLimitStore, {
      maxPairFailures: rateLimitConfig.loginMaxFailures,
      maxEmailFailures: rateLimitConfig.loginEmailMaxFailures,
      maxIpFailures: rateLimitConfig.loginIpMaxFailures,
      windowSeconds: rateLimitConfig.loginWindowSeconds,
    });
  const channelSender =
    deps.channelSender ?? createChannelSender(mailer, deps.telegramBotToken ?? null);
  const retryCooldownMs = Math.max(deps.retryCooldownMs ?? 30_000, 0);
  // Delivery recording is best-effort: sanitized before the sink, errors and
  // timeouts are warn-logged and never fail the request that triggered a send.
  const deliveryRecorder = createDeliveryRecorder(
    async (entry) => {
      await repos.insertNotificationDelivery(entry);
    },
    {
      onError: (err, entry) =>
        routeLogger.warn(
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
  const publicStatus =
    deps.publicStatus ?? ((monitorId: string) => getPublicMonitorStatus(deps.db.db, monitorId));

  const app = new Hono<AppEnv>();

  /** Heap-free per-request client IP (trusted proxy headers or socket peer). */
  const clientIp = (c: Context): string => {
    let remoteAddress: string | null = null;
    try {
      remoteAddress = getConnInfo(c as never).remote.address ?? null;
    } catch {
      remoteAddress = null;
    }
    return resolveClientIp({
      forwardedFor: c.req.header("x-forwarded-for") ?? null,
      realIp: c.req.header("x-real-ip") ?? null,
      remoteAddress,
      trustProxy,
      hops: trustProxyHops,
    });
  };

  const rateLimitedResponse = (c: Context, decision: { retryAfterSeconds: number }) => {
    c.header("Retry-After", String(Math.max(1, Math.ceil(decision.retryAfterSeconds))));
    return c.json({ error: "rate_limited" }, 429);
  };

  const authRateLimitMiddleware = (event: AuthEventName) =>
    async (c: Context, next: () => Promise<void>): Promise<Response | void> => {
      const ip = clientIp(c);
      const limit = await authLimiter.consume(`ip:${ip}`);
      if (!limit.allowed) {
        await recordAuthEvent(repos, routeLogger, {
          event,
          ip,
          metadata: { endpoint: c.req.path, retryAfterSeconds: limit.retryAfterSeconds },
        });
        return rateLimitedResponse(c, limit);
      }
      await next();
    };

  // Security response headers on every API response (incl. 404/errors).
  app.use("*", async (c, next) => {
    const https = isHttpsRequest({
      url: c.req.url,
      forwardedProto: c.req.header("x-forwarded-proto") ?? null,
      trustProxy,
    });
    const headers = buildSecurityHeaders({
      https,
      hstsMaxAgeSeconds,
      hstsIncludeSubDomains,
    });
    for (const [name, value] of Object.entries(headers)) c.header(name, value);
    await next();
  });

  // Shared public-endpoint limiter. The subscribe endpoint has its own
  // stricter bucket below and is skipped here to avoid double counting.
  app.use("/v1/public/*", async (c, next) => {
    const isSubscribe = c.req.method === "POST" && c.req.path.endsWith("/subscribe");
    if (isSubscribe) return next();
    const ip = clientIp(c);
    const decision = await publicLimiter.consume(`ip:${ip}`);
    if (!decision.allowed) {
      routeLogger.warn({ ip, path: c.req.path }, "public endpoint rate limited");
      return rateLimitedResponse(c, decision);
    }
    return next();
  });

  // Per-IP auth throttling for account-security and second-factor endpoints
  // (password reset, e-mail verification resend/verify, 2FA challenge verify),
  // sharing the same rl:auth bucket as login/register/OAuth.
  app.use("/v1/auth/forgot-password", authRateLimitMiddleware("auth.password_reset_rate_limited"));
  app.use("/v1/auth/reset-password", authRateLimitMiddleware("auth.password_reset_rate_limited"));
  app.use("/v1/auth/verify-email", authRateLimitMiddleware("auth.verification_rate_limited"));
  app.use("/v1/auth/resend-verification", authRateLimitMiddleware("auth.verification_rate_limited"));
  app.use("/v1/auth/2fa/verify", authRateLimitMiddleware("auth.two_factor_rate_limited"));

  const oauth: OAuthConfig = deps.oauth ?? {
    github: null,
    redirectBase: "http://localhost:3000",
    dashboardUrl: "http://localhost:3001",
  };
  /** Post-OAuth failure redirect back to the dashboard login form. */
  const oauthFail = (c: Context, code: string) => c.redirect(`${oauth.dashboardUrl.replace(/\/+$/, "")}/login?error=${code}`);

  const mcpModule =
    deps.mcpConfig?.enabled === true
      ? createMcpModule({
          app,
          repos,
          jwtSecret: deps.jwtSecret,
          config: deps.mcpConfig,
          dashboardUrl: oauth.dashboardUrl,
          extensions: deps.extensions?.mcp ?? [],
        })
      : null;
  if (mcpModule) app.route("/", mcpModule.publicRoutes);

  /**
   * Creates a revocable session row and returns a JWT carrying its id. The
   * client hints are stored for the account → sessions screen only.
   */
  const issueSession = async (c: Context, userId: string): Promise<string> => {
    const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    const session = await repos.createSession({
      userId,
      expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000),
      userAgent: c.req.header("user-agent")?.slice(0, 500) ?? null,
      ip: (forwarded || c.req.header("x-real-ip") || null)?.slice(0, 100) ?? null,
    });
    return signSession(userId, deps.jwtSecret, SESSION_TTL_SECONDS, session.id);
  };

  /**
   * Creates a short-lived, single-use pending challenge after the first factor
   * (password or OAuth) passed. The returned plaintext token is only sent to
   * the client; the database stores its SHA-256 hash.
   */
  const issueTwoFactorChallenge = async (
    c: Context,
    user: Pick<User, "id">,
    source: "password" | "oauth",
  ): Promise<{ token: string; expiresAt: Date }> => {
    const token = generateTwoFactorChallengeToken();
    const expiresAt = new Date(Date.now() + TWO_FACTOR_CHALLENGE_TTL_SECONDS * 1000);
    const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    await repos.pruneExpiredTwoFactorChallenges(user.id, new Date());
    await repos.createTwoFactorChallenge({
      userId: user.id,
      tokenHash: hashTwoFactorChallengeToken(token),
      source,
      expiresAt,
      userAgent: c.req.header("user-agent")?.slice(0, 500) ?? null,
      ip: (forwarded || c.req.header("x-real-ip") || null)?.slice(0, 100) ?? null,
    });
    return { token, expiresAt };
  };


  // ---- public ----

  app.get("/health", (c) => c.json({ status: "ok", uptimeSeconds: Math.round(process.uptime()) }));

  // Public OpenAPI 3.1 document (canonical /openapi.json, mirrored under /v1).
  const openApiDocument = loadOpenApiSpec();
  app.get("/openapi.json", (c) =>
    c.json(openApiDocument, 200, { "cache-control": "public, max-age=300" }),
  );
  app.get("/v1/openapi.json", (c) =>
    c.json(openApiDocument, 200, { "cache-control": "public, max-age=300" }),
  );

  app.get("/ready", async (c) => {
    const results: Record<string, string> = {};
    try {
      await deps.db.db.execute(sql`select 1`);
      results.postgres = "ok";
    } catch {
      results.postgres = "error";
    }
    if (redisPing) {
      try {
        results.redis = (await redisPing()) ? "ok" : "error";
      } catch {
        results.redis = "error";
      }
    } else {
      results.redis = "disabled";
    }
    const allOk = results.postgres === "ok" && results.redis !== "error";
    return c.json(results, allOk ? 200 : 503);
  });

  app.post("/v1/auth/register", async (c) => {
    const ip = clientIp(c);
    const limit = await authLimiter.consume(`ip:${ip}`);
    if (!limit.allowed) {
      await recordAuthEvent(repos, routeLogger, {
        event: "auth.register_rate_limited",
        ip,
        metadata: { endpoint: "/v1/auth/register", retryAfterSeconds: limit.retryAfterSeconds },
      });
      return rateLimitedResponse(c, limit);
    }
    const body = registerSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const existing = await repos.getUserByEmail(body.data.email);
    if (existing) {
      return c.json({ error: "email_taken" }, 409);
    }
    const user = await repos.insertUser({
      email: body.data.email,
      passwordHash: await hashPassword(body.data.password),
      name: body.data.name ?? null,
    });
    // personal workspace — middleware also self-heals missing ones
    const workspace = await repos.createWorkspace({ name: `${user.name ?? user.email.split("@")[0]}'s workspace` });
    await repos.addMember({ workspaceId: workspace.id, userId: user.id, role: "owner" });
    // New password accounts start unverified (non-blocking); send the link when
    // SMTP is configured. Failure never blocks registration.
    if (mailer) await sendVerificationEmail(repos, mailer, user, oauth.dashboardUrl);
    return c.json({ id: user.id, email: user.email, name: user.name }, 201);
  });

  app.post("/v1/auth/login", async (c) => {
    const ip = clientIp(c);
    const routeLimit = await authLimiter.consume(`ip:${ip}`);
    if (!routeLimit.allowed) {
      await recordAuthEvent(repos, routeLogger, {
        event: "auth.login_rate_limited",
        ip,
        metadata: { endpoint: "/v1/auth/login", retryAfterSeconds: routeLimit.retryAfterSeconds },
      });
      return rateLimitedResponse(c, routeLimit);
    }
    const body = loginSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const email = body.data.email.trim().toLowerCase();
    // Combined (email, IP), email and IP signals: time-limited lockout with
    // Retry-After. Checked before password hashing so lockouts are cheap.
    const throttle = await loginThrottle.check(email, ip);
    if (!throttle.allowed) {
      await recordAuthEvent(repos, routeLogger, {
        event: "auth.login_locked",
        email,
        ip,
        metadata: {
          endpoint: "/v1/auth/login",
          lockedSignals: throttle.lockedSignals,
          retryAfterSeconds: throttle.retryAfterSeconds,
        },
      });
      c.header("Retry-After", String(Math.max(1, Math.ceil(throttle.retryAfterSeconds))));
      return c.json({ error: "too_many_attempts" }, 429);
    }
    const user = await repos.getUserByEmail(body.data.email);
    // Always run scrypt (dummy hash for unknown users) — no timing oracle.
    const passwordHash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const passwordOk = await verifyPassword(body.data.password, passwordHash);
    if (!user || !user.passwordHash || !passwordOk) {
      await recordAuthEvent(repos, routeLogger, {
        event: "auth.login_failed",
        email,
        ip,
        userId: user?.id ?? null,
        metadata: { endpoint: "/v1/auth/login", reason: "invalid_credentials" },
      });
      return c.json({ error: "invalid_credentials" }, 401);
    }
    // Accounts with 2FA enabled do not receive a session until the second
    // factor is verified; non-2FA login stays exactly as before.
    // Successful password proof clears account-scoped failure counters.
    await loginThrottle.resetOnSuccess(email, ip);
    await recordAuthEvent(repos, routeLogger, {
      event: "auth.login_succeeded",
      email,
      ip,
      userId: user.id,
      metadata: {
        endpoint: "/v1/auth/login",
        twoFactorRequired: hasTwoFactorEnabled(user),
      },
    });
    if (hasTwoFactorEnabled(user)) {
      const challenge = await issueTwoFactorChallenge(c, user, "password");
      return c.json({
        requiresTwoFactor: true,
        challengeToken: challenge.token,
        expiresInSeconds: TWO_FACTOR_CHALLENGE_TTL_SECONDS,
      });
    }
    return c.json({ token: await issueSession(c, user.id) });
  });

  /**
   * Completes a pending two-factor login challenge with a TOTP code or a
   * single-use recovery code. The challenge expires after 5 minutes, can be
   * used once, and locks after repeated failed attempts.
   */
  app.post("/v1/auth/2fa/verify", async (c) => {
    const body = twoFactorVerifySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const challenge = await repos.getTwoFactorChallengeByTokenHash(
      hashTwoFactorChallengeToken(body.data.challengeToken),
    );
    if (!challenge) return c.json({ error: "challenge_invalid" }, 401);
    if (challenge.usedAt) return c.json({ error: "challenge_used" }, 401);
    if (challenge.expiresAt.getTime() <= Date.now()) {
      return c.json({ error: "challenge_expired" }, 401);
    }
    if (challenge.failedAttempts >= TWO_FACTOR_MAX_ATTEMPTS) {
      return c.json({ error: "challenge_locked", attemptsRemaining: 0 }, 429);
    }

    const user = await repos.getUserById(challenge.userId);
    if (!user || !hasTwoFactorEnabled(user) || !user.twoFactorSecret) {
      return c.json({ error: "challenge_invalid" }, 401);
    }

    const code = body.data.code.trim();
    const method: "totp" | "recovery" = isTotpCodeFormat(code) ? "totp" : "recovery";
    let valid = false;
    if (method === "totp") {
      valid = verifyTotp(user.twoFactorSecret, code);
    } else if (normalizeRecoveryCode(code).length === RECOVERY_CODE_LENGTH) {
      valid = await repos.consumeRecoveryCode(user.id, hashRecoveryCode(code));
    }

    if (!valid) {
      const attempts = await repos.incrementTwoFactorChallengeFailures(challenge.id);
      // Never include the submitted code (or any secret) in audit metadata.
      await auditAccountEvent(repos, user.id, "two_factor.challenge_failed", { method });
      if (attempts >= TWO_FACTOR_MAX_ATTEMPTS) {
        return c.json({ error: "challenge_locked", attemptsRemaining: 0 }, 429);
      }
      return c.json(
        { error: "invalid_code", attemptsRemaining: Math.max(TWO_FACTOR_MAX_ATTEMPTS - attempts, 0) },
        401,
      );
    }

    const claimed = await repos.useTwoFactorChallenge(challenge.id);
    if (!claimed) return c.json({ error: "challenge_used" }, 401);
    if (method === "recovery") {
      await auditAccountEvent(repos, user.id, "two_factor.recovery_code_used", {
        method: "recovery",
        context: "login",
      });
    }
    return c.json({ token: await issueSession(c, user.id) });
  });

  // ---- OAuth login (optional; GitHub only, self-host default: off) ----

  /** Feature probe for the dashboard's "Continue with GitHub" button. */
  app.get("/v1/auth/oauth/github/status", (c) => {
    if (!githubEnabled(oauth)) return c.json({ enabled: false });
    return c.json({ enabled: true, authorizeUrl: authorizeEntryPoint(oauth) });
  });

  /** Sends the browser to GitHub; also plants the CSRF state cookie here. */
  app.get("/v1/auth/oauth/github", async (c) => {
    if (!githubEnabled(oauth)) return c.json({ error: "oauth_disabled" }, 404);
    const ip = clientIp(c);
    const limit = await authLimiter.consume(`ip:${ip}`);
    if (!limit.allowed) {
      await recordAuthEvent(repos, routeLogger, {
        event: "auth.oauth_rate_limited",
        ip,
        metadata: { endpoint: "/v1/auth/oauth/github", retryAfterSeconds: limit.retryAfterSeconds },
      });
      return rateLimitedResponse(c, limit);
    }
    const state = createState(deps.jwtSecret);
    setCookie(c, OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: "Lax",
      // the callback is https when the deployment is; plain http (dev) needs insecure cookies
      secure: oauth.redirectBase.startsWith("https://"),
      path: "/",
      maxAge: OAUTH_STATE_TTL_SECONDS,
    });
    return c.redirect(buildAuthorizeUrl(oauth, state));
  });

  /**
   * GitHub sends the user back here with ?code + ?state. Validates the state
   * (cookie ↔ query, HMAC + expiry), exchanges the code server-side, then
   * find-or-creates the user by e-mail (existing accounts are logged into
   * as-is; no password change) and redirects to the dashboard route handler
   * that turns the one-hop JWT into the httpOnly session cookie.
   */
  app.get("/v1/auth/oauth/github/callback", async (c) => {
    if (!githubEnabled(oauth)) return c.json({ error: "oauth_disabled" }, 404);
    const ip = clientIp(c);
    const limit = await authLimiter.consume(`ip:${ip}`);
    if (!limit.allowed) {
      await recordAuthEvent(repos, routeLogger, {
        event: "auth.oauth_rate_limited",
        ip,
        metadata: { endpoint: "/v1/auth/oauth/github/callback", retryAfterSeconds: limit.retryAfterSeconds },
      });
      return rateLimitedResponse(c, limit);
    }
    const state = c.req.query("state");
    const cookieState = getCookie(c, OAUTH_STATE_COOKIE) ?? undefined;
    if (
      !c.req.query("code") ||
      !state ||
      state !== cookieState ||
      !verifyState(state, deps.jwtSecret)
    ) {
      return oauthFail(c, "oauth_state_mismatch");
    }
    const accessToken = await exchangeCode(oauth, c.req.query("code")!);
    if (!accessToken) return oauthFail(c, "oauth_failed");
    const account = await fetchGithubAccount(accessToken);
    if (!account?.email) return oauthFail(c, "oauth_email_missing");

    const email = account.email.toLowerCase();
    let user = await repos.getUserByEmail(email);
    if (!user) {
      // A trusted (primary+verified) GitHub address marks the new account
      // verified; an untrusted fallback stays unverified and gets a link below.
      user = await repos.insertUser({
        email,
        passwordHash: null, // OAuth-only account
        name: account.name,
        emailVerifiedAt: account.emailVerified ? new Date() : null,
      });
      // personal workspace — same self-healing pattern as password register
      const workspace = await repos.createWorkspace({
        name: `${account.name ?? email.split("@")[0]}'s workspace`,
      });
      await repos.addMember({ workspaceId: workspace.id, userId: user.id, role: "owner" });
      if (!account.emailVerified && mailer) {
        await sendVerificationEmail(repos, mailer, user, oauth.dashboardUrl);
      }
    } else if (account.emailVerified && !user.emailVerifiedAt) {
      // Signing in with a provider-verified address proves ownership.
      await repos.markEmailVerified(user.id);
    }

    // OAuth is only the first factor: accounts with 2FA must still complete a
    // pending challenge instead of receiving a session token here.
    if (hasTwoFactorEnabled(user)) {
      const challenge = await issueTwoFactorChallenge(c, user, "oauth");
      deleteCookie(c, OAUTH_STATE_COOKIE, { path: "/" });
      return c.redirect(
        `${oauth.dashboardUrl.replace(/\/+$/, "")}/api/auth/oauth/github/callback?challenge=${encodeURIComponent(challenge.token)}`,
      );
    }

    const token = await issueSession(c, user.id);
    deleteCookie(c, OAUTH_STATE_COOKIE, { path: "/" });
    return c.redirect(
      `${oauth.dashboardUrl.replace(/\/+$/, "")}/api/auth/oauth/github/callback?token=${encodeURIComponent(token)}`,
    );
  });

  // Public account-security endpoints (password reset, e-mail verification).
  // Registered before the auth middleware: the emailed tokens are the proof.
  app.route("/v1/auth", createPublicAccountRoutes(repos, mailer, oauth.dashboardUrl));

  // Feature availability for the dashboard (public: login/forgot-password
  // screens need it before a session exists): whether the Telegram bot token /
  // SMTP are configured on the server.
  app.get("/v1/features", (c) => c.json({ telegram: Boolean(deps.telegramBotToken), email: Boolean(mailer) }));

  // ---- authenticated + workspace context ----

  app.use("/v1/*", async (c, next) => {
    // public endpoints are served without a session
    if (c.req.path.startsWith("/v1/public/")) return next();
    // push (heartbeat) endpoint is token-authed via its URL path segment
    if (c.req.path.startsWith("/v1/push/")) return next();

    const header = c.req.header("authorization");
    const rawToken = header?.startsWith("Bearer ") ? header.slice(7).trim() : null;
    if (!rawToken) {
      return c.json({ error: "unauthorized" }, 401);
    }

    let userId: string;
    let apiToken: Awaited<ReturnType<typeof authenticateApiToken>> = null;

    if (isApiTokenBearer(rawToken)) {
      // REST personal access tokens are hashed at rest and resolved by SHA-256
      // hash lookup. Bearer auth is independent of cookies (CSRF-safe).
      apiToken = await authenticateApiToken(rawToken, repos);
      if (!apiToken) {
        c.header("www-authenticate", 'Bearer realm="staysgreen-api", error="invalid_token"');
        return c.json({ error: "invalid_token", message: "Invalid, expired or revoked API token." }, 401);
      }
      userId = apiToken.userId;
      c.set("authType", "api_token");
      c.set("apiTokenId", apiToken.id);
      c.set("apiTokenScopes", apiToken.scopes);
      c.set("tokenWorkspaceId", apiToken.workspaceId);
      const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
      const ip = (forwarded || c.req.header("x-real-ip") || null)?.slice(0, 100) ?? null;
      if (!apiToken.lastUsedAt || Date.now() - apiToken.lastUsedAt.getTime() > 5 * 60_000) {
        await repos.touchApiToken?.(apiToken.id, ip).catch(() => undefined);
      }
    } else {
      const verified = await verifySessionDetails(rawToken, deps.jwtSecret);
      if (!verified) {
        return c.json({ error: "unauthorized" }, 401);
      }

      // Revocable sessions: tokens minted since the sessions migration carry a
      // sid that must still be present, unrevoked and unexpired. Legacy tokens
      // without a sid are accepted for backwards compatibility.
      if (verified.sessionId) {
        const session = await repos.getSession(verified.sessionId);
        if (
          !session ||
          session.userId !== verified.userId ||
          session.revokedAt ||
          session.expiresAt.getTime() <= Date.now()
        ) {
          return c.json({ error: "unauthorized" }, 401);
        }
        c.set("sessionId", verified.sessionId);
        // Keep "last active" useful without writing on every single request.
        if (Date.now() - session.lastSeenAt.getTime() > 5 * 60_000) {
          await repos.touchSession(verified.sessionId).catch(() => {});
        }
      }

      userId = verified.userId;
      c.set("authType", "session");
      c.set("tokenWorkspaceId", null);
    }

    c.set("userId", userId);

    // workspace context: x-workspace-id header when provided, otherwise the
    // user's first workspace (auto-created when missing — self-healing).
    // A workspace-pinned PAT always resolves to its pinned workspace.
    const headerWorkspace = c.req.header("x-workspace-id");
    let workspace: Workspace | null = null;
    let role = "owner";

    if (apiToken?.workspaceId) {
      if (headerWorkspace && headerWorkspace !== apiToken.workspaceId) {
        return c.json(
          { error: "workspace_forbidden", message: "This API token is restricted to a different workspace." },
          403,
        );
      }
      const member = await repos.getMember(apiToken.workspaceId, userId);
      if (!member) {
        return c.json(
          { error: "forbidden", message: "You are no longer a member of this token's workspace." },
          403,
        );
      }
      workspace = await repos.getWorkspace(apiToken.workspaceId);
      if (!workspace) {
        return c.json({ error: "forbidden", message: "Token workspace no longer exists." }, 403);
      }
      role = member.role;
    } else {
      if (headerWorkspace) {
        const member = await repos.getMember(headerWorkspace, userId);
        if (member) {
          workspace = await repos.getWorkspace(headerWorkspace);
          role = member.role;
        } else {
          // A cookie pointing at a deleted workspace must not lock the user out
          // of every API call; fall through to the first remaining workspace.
          const stillExists = await repos.getWorkspace(headerWorkspace);
          if (stillExists) return c.json({ error: "not_a_member" }, 403);
        }
      }

      if (!workspace) {
        const memberships = await repos.listWorkspacesForUser(userId);
        if (memberships.length === 0) {
          const user = await repos.getUserById(userId);
          workspace = await repos.createWorkspace({
            name: `${user?.name ?? userId}'s workspace`,
          });
          await repos.addMember({ workspaceId: workspace.id, userId, role: "owner" });
        } else {
          workspace = memberships[0]!.workspace;
          role = memberships[0]!.role;
        }
      }
    }

    c.set("workspaceId", workspace!.id);
    c.set("role", role);

    if (apiToken) {
      // Workspace pinning also applies to routes that take the workspace id in
      // the path (/v1/workspaces/:id/...).
      if (apiToken.workspaceId) {
        const pathWorkspaceId = workspaceIdFromPath(c.req.path);
        if (pathWorkspaceId && pathWorkspaceId !== apiToken.workspaceId) {
          return c.json(
            { error: "workspace_forbidden", message: "This API token is restricted to a different workspace." },
            403,
          );
        }
      }

      const access = apiTokenRouteAccess(c.req.method, c.req.path);
      if (!access) {
        return c.json(
          { error: "forbidden", message: "This endpoint is not available to API tokens." },
          403,
        );
      }
      if (access.kind === "session_only") {
        return c.json(
          {
            error: "session_required",
            message: "This endpoint requires a browser login session, not an API token.",
          },
          403,
        );
      }
      if (!tokenHasScopes(apiToken.scopes, access.scopes)) {
        return c.json(
          {
            error: "insufficient_scope",
            message: `API token is missing required scope(s): ${access.scopes.join(", ")}`,
            requiredScopes: access.scopes,
            missingScopes: missingTokenScopes(apiToken.scopes, access.scopes),
          },
          403,
        );
      }
    }

    await next();
  });

  app.get("/v1/auth/me", async (c) => {
    const user = await repos.getUserById(c.get("userId"));
    if (!user) return c.json({ error: "not_found" }, 404);
    return c.json({
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt,
      hasPassword: Boolean(user.passwordHash),
      emailVerified: Boolean(user.emailVerifiedAt),
      emailVerifiedAt: user.emailVerifiedAt ?? null,
      twoFactorEnabled: hasTwoFactorEnabled(user),
      workspaceId: c.get("workspaceId"),
      role: c.get("role"),
    });
  });

  app.route(
    "/v1/auth",
    createAccountRoutes(repos, { mailer, dashboardUrl: oauth.dashboardUrl }),
  );
  app.route("/v1/api-tokens", createApiTokenRoutes(repos));

  if (mcpModule) app.route("/v1/mcp", mcpModule.managementRoutes);

  // Worker liveness / system health (sanitised status for all members,
  // detailed diagnostics for workspace owners/admins).
  app.route(
    "/v1/system",
    createSystemRoutes(repos, { staleThresholdSeconds: deps.workerStaleSeconds ?? 120 }),
  );

  /**
   * First-run setup progress for the dashboard checklist. Completion is
   * derived from live workspace rows (no extra persistence): counts of
   * monitors, notification channels, status pages, members and pending
   * invites. Viewers get an empty snapshot (checklist hidden); pending
   * invites are only queried for owner/admin roles.
   */
  app.get("/v1/onboarding", async (c) => {
    const role = c.get("role");
    const workspaceId = c.get("workspaceId");
    if (!canWrite(role)) {
      return c.json({
        workspaceId,
        canWrite: false,
        canManage: false,
        counts: { monitors: 0, channels: 0, statusPages: 0, members: 0, pendingInvites: 0 },
      });
    }
    const manage = canManage(role);
    const [monitors, channels, statusPages, members, pendingInvites] = await Promise.all([
      repos.listMonitors(workspaceId),
      repos.listNotificationChannels(workspaceId),
      repos.listStatusPages(workspaceId),
      repos.listMembers(workspaceId),
      manage ? repos.countActiveInvites(workspaceId) : Promise.resolve(0),
    ]);
    return c.json({
      workspaceId,
      canWrite: true,
      canManage: manage,
      counts: {
        monitors: monitors.length,
        channels: channels.length,
        statusPages: statusPages.length,
        members: members.length,
        pendingInvites,
      },
    });
  });

  // ---- e-mail deliverability (test-send + workspace suppression list) ----
  app.route("/v1/email", createEmailRoutes(repos, mailer));
  app.route("/v1/email-suppressions", createEmailSuppressionRoutes(repos));

  // ---- workspaces & invites ----

  app.route(
    "/v1/workspaces",
    createWorkspaceRoutes(repos, mailer, {
      retentionPolicy: deps.retentionPolicy ?? null,
      retentionDefaultDays: deps.retentionDefaultDays ?? 14,
    }),
  );
  app.route(
    "/v1/workspace-config",
    createWorkspaceConfigRoutes(repos, { retentionPolicy: deps.retentionPolicy ?? null }),
  );

  app.post("/v1/invites/accept", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { token?: string } | null;
    if (!body?.token || typeof body.token !== "string") {
      return c.json({ error: "invalid_body" }, 400);
    }
    const invite = await repos.getInviteByToken(body.token);
    if (!invite || invite.status !== "pending") {
      return c.json({ error: "invite_not_found" }, 404);
    }
    const pinnedWorkspace = c.get("tokenWorkspaceId");
    if (pinnedWorkspace && invite.workspaceId !== pinnedWorkspace) {
      return c.json(
        { error: "workspace_forbidden", message: "This API token is restricted to a different workspace." },
        403,
      );
    }
    if (invite.expiresAt.getTime() < Date.now()) {
      return c.json({ error: "invite_expired" }, 410);
    }
    const user = await repos.getUserById(c.get("userId"));
    if (!user || user.email.toLowerCase() !== invite.email) {
      return c.json({ error: "email_mismatch" }, 403);
    }
    if (await repos.getMember(invite.workspaceId, c.get("userId"))) {
      return c.json({ error: "already_a_member" }, 409);
    }
    const member = await repos.addMember({
      workspaceId: invite.workspaceId,
      userId: c.get("userId"),
      role: invite.role,
    });
    await repos.setInviteStatus(invite.id, "accepted");
    await audit(
      c,
      repos,
      "invite.accepted",
      { type: "invite", id: invite.id },
      { email: invite.email, role: invite.role },
      { workspaceId: invite.workspaceId },
    );
    await notify(
      c,
      repos,
      {
        type: "invite.accepted",
        title: `${user.name ?? user.email} accepted your invitation`,
        body: `They joined the workspace as ${invite.role}.`,
        link: "/workspaces",
      },
      { workspaceId: invite.workspaceId },
    );
    return c.json({ ok: true, workspaceId: member.workspaceId, role: member.role });
  });

  // ---- monitors ----

  app.post("/v1/monitors", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const body = createMonitorSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const requestedChannels = [
      ...(body.data.notificationChannelIds ?? []),
      ...(body.data.escalationChannelId ? [body.data.escalationChannelId] : []),
    ];
    if (
      requestedChannels.length &&
      !(await repos.ownsNotificationChannels(c.get("workspaceId"), requestedChannels))
    ) {
      return c.json({ error: "channel_not_owned" }, 403);
    }
    const monitor = await repos.insertMonitor(c.get("workspaceId"), c.get("userId"), body.data);
    await repos.setMonitorNotificationChannels(monitor.id, body.data.notificationChannelIds ?? []);
    await audit(c, repos, "monitor.created", { type: "monitor", id: monitor.id }, {
      name: monitor.name,
      type: monitor.type,
      target: monitor.target,
    });
    return c.json(await withChannelIds(monitor, repos), 201);
  });

  app.get("/v1/monitors", async (c) => {
    const monitors = await annotateMaintenance(
      c.get("workspaceId"),
      await repos.listMonitors(c.get("workspaceId")),
      repos,
    ).then((l) => l.map((m) => sanitizePushToken(m, c)));
    const annotated = await annotateChannels(c.get("workspaceId"), monitors, repos);
    // opt-in per-monitor uptime (dashboard list page uses it for the
    // "uptime 24h" sort); omitted by default to keep the list cheap.
    if (c.req.query("include") !== "uptime") return c.json(annotated);
    return c.json(
      await Promise.all(
        annotated.map(async (m) => ({ ...m, uptime24h: (await repos.getMonitorUptimeWindows(m.id)).h24 })),
      ),
    );
  });

  /**
   * Bulk actions over workspace-owned monitors: pause/resume/delete.
   * Unknown or foreign-workspace ids are reported in `failed`, never applied.
   */
  app.post("/v1/monitors/bulk", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const body = bulkMonitorActionSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const { action, ids } = body.data;
    const applied =
      action === "delete"
        ? await repos.bulkDelete(ids, c.get("workspaceId"))
        : await repos.bulkUpdateStatus(ids, c.get("workspaceId"), action === "pause" ? "paused" : "pending");
    const ok = new Set(applied);
    return c.json({ ok: applied.length, failed: ids.filter((id) => !ok.has(id)) });
  });

  // ---- bulk export & import (format v1, see monitor-transfer.ts) ----

  /**
   * GET /v1/monitors/export — portable JSON of every monitor in the
   * workspace. Available to any role incl. viewer (read-only operation);
   * the UI hides the button for viewers but scripts may call it.
   */
  app.get("/v1/monitors/export", async (c) => {
    const payload = buildExportPayload(await repos.listMonitors(c.get("workspaceId")));
    const date = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(payload, null, 2), {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="monitors-export-${date}.json"`,
      },
    });
  });

  /**
   * POST /v1/monitors/import — best-effort per-row import (NOT all-or-nothing):
   * each entry is validated with the same schema as create and inserted
   * independently, so one bad row doesn't block the rest. Duplicate names are
   * allowed (the API never enforced name uniqueness). Entries with
   * `paused: true` are created paused (insertMonitor defaults to "pending",
   * so a follow-up update sets status "paused"); any other `paused` value is
   * treated as false. Max 100 entries per call.
   */
  app.post("/v1/monitors/import", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const body = importMonitorsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    let created = 0;
    const failed: Array<{ index: number; error: string }> = [];
    for (const [index, raw] of body.data.monitors.entries()) {
      const parsed = createMonitorSchema.safeParse(raw);
      if (!parsed.success) {
        failed.push({ index, error: summarizeIssues(parsed.error) });
        continue;
      }
      // `paused` is deliberately outside createMonitorSchema (export-only
      // concern); validate it as a plain boolean-or-absent flag.
      const wantsPaused =
        raw !== null && typeof raw === "object" && (raw as { paused?: unknown }).paused === true;
      // An imported escalation channel id references a workspace-scoped FK;
      // never let a row bind to another workspace's channel.
      if (
        parsed.data.escalationChannelId &&
        !(await repos.ownsNotificationChannels(c.get("workspaceId"), [parsed.data.escalationChannelId]))
      ) {
        failed.push({ index, error: "channel_not_owned" });
        continue;
      }
      try {
        const monitor = await repos.insertMonitor(c.get("workspaceId"), c.get("userId"), parsed.data);
        if (wantsPaused) {
          await repos.updateMonitor(monitor.id, c.get("workspaceId"), { status: "paused" });
        }
        created += 1;
      } catch (err) {
        failed.push({ index, error: err instanceof Error ? err.message : "insert_failed" });
      }
    }
    return c.json({ created, failed });
  });

  const monitorRoutes = new Hono<AppEnv>();

  monitorRoutes.get("/", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const annotated = (await annotateMaintenance(c.get("workspaceId"), [monitor], repos))[0];
    return c.json(await withChannelIds(sanitizePushToken(annotated!, c), repos));
  });

  /**
   * Rotates the push token of a heartbeat monitor. Write-gated and destructive
   * (the old push URL stops working immediately) — the dashboard wraps it in a
   * ConfirmAction dialog.
   */
  monitorRoutes.post("/regenerate-token", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const existing = await repos.getMonitor(id, c.get("workspaceId"));
    if (!existing) return c.json({ error: "not_found" }, 404);
    if (existing.type !== "push") {
      return c.json({ error: "not_a_push_monitor" }, 400);
    }
    const rotated = await repos.rotatePushToken(id, c.get("workspaceId"));
    if (!rotated) return c.json({ error: "not_found" }, 404);
    return c.json(rotated);
  });

  monitorRoutes.get("/checks", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    // Optional time window: returns only checks newer than now-window.
    const windowParam = c.req.query("window");
    let since: Date | undefined;
    if (windowParam !== undefined) {
      const ms = CHECK_WINDOWS[windowParam];
      if (ms === undefined) return c.json({ error: "invalid_window" }, 400);
      since = new Date(Date.now() - ms);
    }
    const limit = Math.min(Number(c.req.query("limit") ?? "20") || 20, since ? 1000 : 100);
    return c.json(
      since
        ? await repos.listChecksSince(monitor.id, since, limit)
        : await repos.listChecks(monitor.id, limit),
    );
  });

  /**
   * Latest per-region probe state (region, status, last check, response time,
   * failure count, stale marker) + the monitor's effective confirmation window.
   * Fed by monitor_region_states, so it reflects persisted state even while a
   * region is offline (marked stale) instead of recomputing from checks.
   */
  monitorRoutes.get("/regions", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const states = await repos.listMonitorRegions(monitor.id);
    const now = new Date();
    const windowMs = confirmationWindowMs({
      intervalSeconds: monitor.intervalSeconds,
      timeoutSeconds: monitor.timeoutSeconds,
      failureThreshold: monitor.failureThreshold,
      responseTimeThresholdMs: monitor.responseTimeThresholdMs,
      responseTimeThresholdConsecutive: monitor.responseTimeThresholdConsecutive,
    });
    return c.json({
      minFailedRegions: monitor.minFailedRegions,
      confirmationWindowSeconds: Math.round(windowMs / 1000),
      regions: states.map((s) => ({
        region: s.region,
        status: s.status,
        consecutiveFailures: s.consecutiveFailures,
        lastCheckedAt: s.lastCheckedAt?.toISOString() ?? null,
        lastOk: s.lastOk,
        lastResponseTimeMs: s.lastResponseTimeMs,
        lastError: s.lastError,
        stale: !isRegionFresh(s.lastCheckedAt, now, windowMs),
      })),
    });
  });

  monitorRoutes.get("/incidents", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const limit = Math.min(Number(c.req.query("limit") ?? "20") || 20, 100);
    const incidents = await repos.listIncidents(monitor.id, limit);
    return c.json(incidents.map((incident) => incidentWithVisibility(incident)));
  });

  monitorRoutes.get("/uptime", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const windowParam = c.req.query("window") ?? "24h";
    if (!["24h", "7d", "30d"].includes(windowParam)) {
      return c.json({ error: "invalid_window" }, 400);
    }
    return c.json({
      windows: await repos.getMonitorUptimeWindows(monitor.id),
      buckets: await repos.getUptimeBuckets(monitor.id, windowParam as "24h" | "7d" | "30d"),
    });
  });

  /**
   * Starts/replaces a notification snooze for a monitor. While active
   * (snoozedUntil > now) checks/status/incidents keep updating but every
   * notification (channels, legacy fields, subscribers, bell, reminders) is
   * suppressed. Bounded 15 minutes .. 30 days.
   */
  monitorRoutes.post("/snooze", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const existing = await repos.getMonitor(id, c.get("workspaceId"));
    if (!existing) return c.json({ error: "not_found" }, 404);
    const body = snoozeMonitorSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const now = new Date();
    const snoozedUntil = snoozedUntilFrom(body.data.durationMinutes, now);
    const reason = body.data.reason?.trim() ? body.data.reason.trim() : null;
    const updated = await repos.snoozeMonitor(id, c.get("workspaceId"), {
      snoozedUntil,
      snoozedAt: now,
      snoozedBy: c.get("userId"),
      snoozeReason: reason,
    });
    if (!updated) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "monitor.snoozed", { type: "monitor", id }, {
      name: updated.name,
      durationMinutes: body.data.durationMinutes,
      snoozedUntil: snoozedUntil.toISOString(),
      reason,
    });
    return c.json(await withChannelIds(updated, repos));
  });

  /** Clears an active snooze immediately; notifications resume on the next event. */
  monitorRoutes.delete("/snooze", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const existing = await repos.getMonitor(id, c.get("workspaceId"));
    if (!existing) return c.json({ error: "not_found" }, 404);
    const updated = await repos.unsnoozeMonitor(id, c.get("workspaceId"));
    if (!updated) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "monitor.unsnoozed", { type: "monitor", id }, { name: updated.name });
    return c.json(await withChannelIds(updated, repos));
  });

  /**
   * Authenticated monitor analytics: response-time trend (hourly rollups +
   * raw p95), 90-day daily uptime heatmap data and incident summary. Readable
   * by every workspace role (incl. viewer); monitor lookup enforces workspace
   * isolation. `range` selects the trend/incident window (24h | 7d | 30d).
   */
  monitorRoutes.get("/analytics", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const range = parseAnalyticsRange(c.req.query("range") ?? "24h");
    if (!range) return c.json({ error: "invalid_range" }, 400);
    const workspace = await repos.getWorkspace(c.get("workspaceId"));
    const rawRetentionDays =
      workspace?.retentionDays ?? deps.retentionDefaultDays ?? 14;
    return c.json(await repos.getMonitorAnalytics(monitor.id, range, rawRetentionDays));
  });

  monitorRoutes.patch("/", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const body = updateMonitorSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    // The update schema has no `type` field (type is immutable), so the
    // keyword/dns/status push-field checks need the monitor's current row from
    // the DB; a status change also needs the prior status to classify
    // pause/resume.
    let existing: Monitor | null = null;
    const pushFieldPresent =
      body.data.graceSeconds !== undefined ||
      body.data.cronExpression !== undefined ||
      body.data.cronTimezone !== undefined ||
      body.data.maxRunSeconds !== undefined;
    const needsExisting =
      body.data.keyword != null ||
      body.data.invertKeyword != null ||
      body.data.dnsRecordType != null ||
      body.data.dnsExpectedValue != null ||
      body.data.httpMethod !== undefined ||
      body.data.httpHeaders !== undefined ||
      body.data.httpBody !== undefined ||
      body.data.httpExpectedStatus !== undefined ||
      body.data.httpAssertions !== undefined ||
      body.data.minFailedRegions !== undefined ||
      body.data.grpcService !== undefined ||
      body.data.grpcTls !== undefined ||
      body.data.whoisServer !== undefined ||
      body.data.smtpStartTls !== undefined ||
      body.data.status !== undefined ||
      pushFieldPresent;
    if (needsExisting) {
      existing = await repos.getMonitor(id, c.get("workspaceId"));
      if (!existing) return c.json({ error: "not_found" }, 404);
      if (
        (body.data.keyword != null || body.data.invertKeyword != null) &&
        existing.type !== "http"
      ) {
        return c.json(
          {
            error: "invalid_body",
            details: { fieldErrors: { keyword: ["keyword fields are only valid for http monitors"] } },
          },
          400,
        );
      }
      // http-only advanced request fields (method/body/expected status);
      // httpHeaders is shared with websocket upgrade requests
      const httpFieldPresent =
        body.data.httpMethod !== undefined ||
        body.data.httpBody !== undefined ||
        body.data.httpExpectedStatus !== undefined ||
        body.data.httpAssertions !== undefined;
      if (httpFieldPresent && existing.type !== "http") {
        return c.json(
          {
            error: "invalid_body",
            details: {
              fieldErrors: { httpMethod: ["http fields are only valid for http monitors"] },
            },
          },
          400,
        );
      }
      if (
        body.data.httpHeaders !== undefined &&
        existing.type !== "http" &&
        existing.type !== "websocket"
      ) {
        return c.json(
          {
            error: "invalid_body",
            details: {
              fieldErrors: {
                httpHeaders: ["http fields are only valid for http monitors"],
              },
            },
          },
          400,
        );
      }
      if (
        (body.data.grpcService !== undefined || body.data.grpcTls !== undefined) &&
        existing.type !== "grpc"
      ) {
        return c.json(
          {
            error: "invalid_body",
            details: { fieldErrors: { grpcService: ["grpc fields are only valid for grpc monitors"] } },
          },
          400,
        );
      }
      if (body.data.whoisServer !== undefined && existing.type !== "whois") {
        return c.json(
          {
            error: "invalid_body",
            details: { fieldErrors: { whoisServer: ["whois fields are only valid for whois monitors"] } },
          },
          400,
        );
      }
      if (body.data.smtpStartTls !== undefined && existing.type !== "smtp") {
        return c.json(
          {
            error: "invalid_body",
            details: { fieldErrors: { smtpStartTls: ["smtp fields are only valid for smtp monitors"] } },
          },
          400,
        );
      }
      // GET/HEAD never carry a body: check against the EFFECTIVE method
      // (patched method when present, else the stored one)
      if (
        body.data.httpBody != null &&
        existing.type === "http" &&
        ["GET", "HEAD"].includes(body.data.httpMethod ?? existing.httpMethod ?? "GET")
      ) {
        return c.json(
          {
            error: "invalid_body",
            details: {
              fieldErrors: {
                httpBody: ["a request body is not allowed for GET/HEAD requests"],
              },
            },
          },
          400,
        );
      }
      if (
        (body.data.dnsRecordType != null || body.data.dnsExpectedValue != null) &&
        existing.type !== "dns"
      ) {
        return c.json(
          {
            error: "invalid_body",
            details: { fieldErrors: { dnsRecordType: ["dns fields are only valid for dns monitors"] } },
          },
          400,
        );
      }
      // push monitors are region-less; minFailedRegions stays at its default 1
      if (
        body.data.minFailedRegions !== undefined &&
        body.data.minFailedRegions !== 1 &&
        existing.type === "push"
      ) {
        return c.json(
          {
            error: "invalid_body",
            details: {
              fieldErrors: { minFailedRegions: ["push monitors are region-less (minFailedRegions must be 1)"] },
            },
          },
          400,
        );
      }
      // push-only fields: grace, cron schedule, timezone, max run duration
      if (pushFieldPresent && existing.type !== "push") {
        const fieldErrors: Record<string, string[]> = {};
        if (body.data.graceSeconds != null) {
          fieldErrors.graceSeconds = ["graceSeconds is only valid for push monitors"];
        }
        if (body.data.cronExpression != null) {
          fieldErrors.cronExpression = ["schedule fields are only valid for push monitors"];
        }
        if (body.data.cronTimezone != null) {
          fieldErrors.cronTimezone = ["schedule fields are only valid for push monitors"];
        }
        if (body.data.maxRunSeconds != null) {
          fieldErrors.maxRunSeconds = ["schedule fields are only valid for push monitors"];
        }
        if (Object.keys(fieldErrors).length > 0) {
          return c.json({ error: "invalid_body", details: { fieldErrors } }, 400);
        }
      }
      if (existing.type === "push") {
        const effectiveCron =
          body.data.cronExpression !== undefined
            ? body.data.cronExpression
            : existing.cronExpression;
        if (body.data.cronTimezone != null && !effectiveCron) {
          return c.json(
            {
              error: "invalid_body",
              details: {
                fieldErrors: { cronTimezone: ["cronTimezone requires cronExpression"] },
              },
            },
            400,
          );
        }
      }
    }
    const requestedChannels = [
      ...(body.data.notificationChannelIds ?? []),
      ...(body.data.escalationChannelId ? [body.data.escalationChannelId] : []),
    ];
    if (
      requestedChannels.length &&
      !(await repos.ownsNotificationChannels(c.get("workspaceId"), requestedChannels))
    ) {
      return c.json({ error: "channel_not_owned" }, 403);
    }
    const { notificationChannelIds, ...rawPatch } = body.data;
    const patch: typeof rawPatch & { cronTimezone?: string | null } = { ...rawPatch };
    // Normalize schedule timezone on partial patches: a schedule always has a
    // concrete IANA timezone (default UTC); clearing the cron clears timezone.
    if (body.data.cronExpression === null) {
      patch.cronTimezone = null;
    } else if (existing?.type === "push") {
      const effectiveCron =
        body.data.cronExpression !== undefined
          ? body.data.cronExpression
          : existing.cronExpression;
      if (effectiveCron) {
        if (body.data.cronTimezone === undefined && !existing.cronTimezone) {
          patch.cronTimezone = "UTC";
        } else if (body.data.cronTimezone === null) {
          patch.cronTimezone = "UTC";
        }
      } else if (
        body.data.cronExpression !== undefined ||
        body.data.cronTimezone !== undefined
      ) {
        patch.cronTimezone = null;
      }
    }
    const updated = await repos.updateMonitor(id, c.get("workspaceId"), patch);
    if (!updated) return c.json({ error: "not_found" }, 404);
    // present (even empty) = replace the channel selection
    if (notificationChannelIds !== undefined) {
      await repos.setMonitorNotificationChannels(id, notificationChannelIds);
    }
    // Reminder policy edits apply to already-open unacknowledged incidents too
    // (disabling clears pending reminders; changing the interval reschedules).
    if (body.data.alertReminderMinutes !== undefined || body.data.maxReminders !== undefined) {
      await repos.rescheduleOpenIncidentReminders(updated.id, {
        alertReminderMinutes: updated.alertReminderMinutes,
        maxReminders: updated.maxReminders,
      });
    }
    // pause/resume get their own actions; other patches are generic updates
    let action = "monitor.updated";
    if (body.data.status === "paused") action = "monitor.paused";
    else if (body.data.status !== undefined && existing?.status === "paused") action = "monitor.resumed";
    await audit(c, repos, action, { type: "monitor", id: updated.id }, { name: updated.name });
    return c.json(await withChannelIds(updated, repos));
  });

  monitorRoutes.delete("/", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    // name is fetched for the audit trail before the row disappears
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const deleted = await repos.deleteMonitor(id, c.get("workspaceId"));
    if (!deleted) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "monitor.deleted", { type: "monitor", id }, { name: monitor.name });
    return c.json({ deleted: true });
  });

  // ---- monitor incidents: acknowledge + notes ----

  // ---- maintenance windows ----

  app.get("/v1/maintenance-windows", async (c) => {
    return c.json(await repos.listMaintenanceWindows(c.get("workspaceId")));
  });

  app.post("/v1/maintenance-windows", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const body = createMaintenanceWindowSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    if (body.data.monitorIds?.length && !(await repos.ownsMonitors(c.get("workspaceId"), body.data.monitorIds))) {
      return c.json({ error: "monitor_not_owned" }, 403);
    }
    const win = await repos.insertMaintenanceWindow({
      workspaceId: c.get("workspaceId"),
      name: body.data.name,
      startsAt: body.data.startsAt,
      endsAt: body.data.endsAt,
      recurrence: body.data.recurrence,
      monitorIds: body.data.monitorIds ?? null,
    });
    await audit(c, repos, "maintenance.created", { type: "maintenance_window", id: win.id }, {
      name: win.name,
      recurrence: win.recurrence,
    });
    await notify(c, repos, {
      type: "maintenance.created",
      title: `Maintenance scheduled: ${win.name}`,
      body: `Maintenance window "${win.name}" was scheduled by a workspace admin.`,
      link: "/maintenance",
    });
    return c.json(win, 201);
  });

  app.patch("/v1/maintenance-windows/:id", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const existing = await repos.getMaintenanceWindow(id, c.get("workspaceId"));
    if (!existing) return c.json({ error: "not_found" }, 404);
    const body = updateMaintenanceWindowSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    // cross-field validation runs against the merged window
    const merged = {
      name: body.data.name ?? existing.name,
      startsAt: body.data.startsAt ? new Date(body.data.startsAt) : existing.startsAt,
      endsAt: body.data.endsAt ? new Date(body.data.endsAt) : existing.endsAt,
      recurrence: body.data.recurrence ?? existing.recurrence,
      monitorIds: body.data.monitorIds !== undefined ? body.data.monitorIds : existing.monitorIds,
    };
    if (merged.endsAt.getTime() <= merged.startsAt.getTime()) {
      return c.json(
        { error: "invalid_body", details: { fieldErrors: { endsAt: ["endsAt must be after startsAt"] } } },
        400,
      );
    }
    if (merged.recurrence === "weekly" && merged.endsAt.getTime() - merged.startsAt.getTime() >= 604_800_000) {
      return c.json(
        { error: "invalid_body", details: { fieldErrors: { endsAt: ["a weekly window must be shorter than 7 days"] } } },
        400,
      );
    }
    if (merged.monitorIds?.length && !(await repos.ownsMonitors(c.get("workspaceId"), merged.monitorIds))) {
      return c.json({ error: "monitor_not_owned" }, 403);
    }
    const updated = await repos.updateMaintenanceWindow(id, c.get("workspaceId"), merged);
    await audit(c, repos, "maintenance.updated", { type: "maintenance_window", id }, { name: merged.name });
    return c.json(updated);
  });

  app.delete("/v1/maintenance-windows/:id", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    // name is fetched for the audit trail before the row disappears
    const existing = await repos.getMaintenanceWindow(id, c.get("workspaceId"));
    if (!existing) return c.json({ error: "not_found" }, 404);
    const deleted = await repos.deleteMaintenanceWindow(id, c.get("workspaceId"));
    if (!deleted) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "maintenance.deleted", { type: "maintenance_window", id }, { name: existing.name });
    return c.json({ deleted: true });
  });

  // ---- notification channels ----

  // MCP calls the app in-process with a short-lived signed header so the
  // existing secrets:read scope can reveal secrets; its output layer then
  // redacts them again unless the token really holds secrets:read.
  const canRevealChannelSecrets = (c: Context<AppEnv>): boolean =>
    verifyInternalSecretsHeader(deps.jwtSecret, c.req.header(INTERNAL_SECRETS_HEADER));

  const presentChannel = (channel: NotificationChannel, reveal: boolean) =>
    reveal ? channel : redactChannelSecrets(channel);

  app.get("/v1/notification-channels", async (c) => {
    const channels = await repos.listNotificationChannels(c.get("workspaceId"));
    const reveal = canRevealChannelSecrets(c);
    // monitor usage counts power the delete warning in the dashboard
    return c.json(
      await Promise.all(
        channels.map(async (channel) => ({
          ...presentChannel(channel, reveal),
          monitorCount: await repos.countChannelMonitors(channel.id),
        })),
      ),
    );
  });

  app.post("/v1/notification-channels", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const body = createNotificationChannelSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const channel = await repos.insertNotificationChannel({
      workspaceId: c.get("workspaceId"),
      name: body.data.name,
      type: body.data.type,
      slackWebhookUrl: body.data.slackWebhookUrl ?? null,
      telegramChatId: body.data.telegramChatId ?? null,
      emailTo: body.data.emailTo ?? null,
      webhookUrl: body.data.webhookUrl ?? null,
      webhookSecret: body.data.webhookSecret ?? null,
      discordWebhookUrl: body.data.discordWebhookUrl ?? null,
      ntfyServerUrl: body.data.ntfyServerUrl ?? null,
      ntfyTopic: body.data.ntfyTopic ?? null,
      ntfyToken: body.data.ntfyToken ?? null,
      ntfyPriority: body.data.ntfyPriority ?? null,
      ntfyTags: body.data.ntfyTags ?? null,
      gotifyServerUrl: body.data.gotifyServerUrl ?? null,
      gotifyAppToken: body.data.gotifyAppToken ?? null,
      gotifyPriority: body.data.gotifyPriority ?? null,
      teamsWebhookUrl: body.data.teamsWebhookUrl ?? null,
      pagerdutyRoutingKey: body.data.pagerdutyRoutingKey ?? null,
      notifyOn: body.data.notifyOn,
    });
    await audit(
      c,
      repos,
      "notification_channel.created",
      { type: "notification_channel", id: channel.id },
      { name: channel.name, type: channel.type, notifyOn: channel.notifyOn },
    );
    return c.json(
      { ...presentChannel(channel, canRevealChannelSecrets(c)), monitorCount: 0 },
      201,
    );
  });

  const channelRoutes = new Hono<AppEnv>();

  channelRoutes.patch("/", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const existing = await repos.getNotificationChannel(id, c.get("workspaceId"));
    if (!existing) return c.json({ error: "not_found" }, 404);
    const body = updateNotificationChannelSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    // Merge with the stored channel, then re-run the full per-type config
    // validation (type is immutable — same pattern as monitor keyword checks).
    // Omitted fields — and the redaction sentinel returned by GET — preserve
    // the stored value, so saved secrets never round-trip through the client.
    const pick = <K extends keyof NotificationChannel>(field: K): NotificationChannel[K] => {
      const value = body.data[field as keyof typeof body.data];
      if (value === undefined || isRedactedChannelValue(value)) return existing[field];
      return value as NotificationChannel[K];
    };
    const merged = {
      name: body.data.name ?? existing.name,
      type: existing.type,
      slackWebhookUrl: pick("slackWebhookUrl"),
      telegramChatId: pick("telegramChatId"),
      emailTo: pick("emailTo"),
      webhookUrl: pick("webhookUrl"),
      webhookSecret: pick("webhookSecret"),
      discordWebhookUrl: pick("discordWebhookUrl"),
      ntfyServerUrl: pick("ntfyServerUrl"),
      ntfyTopic: pick("ntfyTopic"),
      ntfyToken: pick("ntfyToken"),
      ntfyPriority: pick("ntfyPriority"),
      ntfyTags: pick("ntfyTags"),
      gotifyServerUrl: pick("gotifyServerUrl"),
      gotifyAppToken: pick("gotifyAppToken"),
      gotifyPriority: pick("gotifyPriority"),
      teamsWebhookUrl: pick("teamsWebhookUrl"),
      pagerdutyRoutingKey: pick("pagerdutyRoutingKey"),
      notifyOn: body.data.notifyOn ?? existing.notifyOn,
    };
    const validated = createNotificationChannelSchema.safeParse(merged);
    if (!validated.success) {
      return c.json({ error: "invalid_body", details: validated.error.flatten() }, 400);
    }
    const updated = await repos.updateNotificationChannel(id, c.get("workspaceId"), {
      name: validated.data.name,
      slackWebhookUrl: validated.data.slackWebhookUrl ?? null,
      telegramChatId: validated.data.telegramChatId ?? null,
      emailTo: validated.data.emailTo ?? null,
      webhookUrl: validated.data.webhookUrl ?? null,
      webhookSecret: validated.data.webhookSecret ?? null,
      discordWebhookUrl: validated.data.discordWebhookUrl ?? null,
      ntfyServerUrl: validated.data.ntfyServerUrl ?? null,
      ntfyTopic: validated.data.ntfyTopic ?? null,
      ntfyToken: validated.data.ntfyToken ?? null,
      ntfyPriority: validated.data.ntfyPriority ?? null,
      ntfyTags: validated.data.ntfyTags ?? null,
      gotifyServerUrl: validated.data.gotifyServerUrl ?? null,
      gotifyAppToken: validated.data.gotifyAppToken ?? null,
      gotifyPriority: validated.data.gotifyPriority ?? null,
      teamsWebhookUrl: validated.data.teamsWebhookUrl ?? null,
      pagerdutyRoutingKey: validated.data.pagerdutyRoutingKey ?? null,
      notifyOn: validated.data.notifyOn,
    });
    if (!updated) return c.json({ error: "not_found" }, 404);
    await audit(
      c,
      repos,
      "notification_channel.updated",
      { type: "notification_channel", id },
      {
        name: updated.name,
        type: updated.type,
        notifyOn: updated.notifyOn,
        // Field names only — never values (they may be secrets).
        fields: Object.keys(body.data).filter((key) => key !== "name" && key !== "notifyOn"),
      },
    );
    return c.json({
      ...presentChannel(updated, canRevealChannelSecrets(c)),
      monitorCount: await repos.countChannelMonitors(id),
    });
  });

  channelRoutes.delete("/", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const existing = await repos.getNotificationChannel(id, c.get("workspaceId"));
    const deleted = await repos.deleteNotificationChannel(id, c.get("workspaceId"));
    if (!deleted) return c.json({ error: "not_found" }, 404);
    await audit(
      c,
      repos,
      "notification_channel.deleted",
      { type: "notification_channel", id },
      existing ? { name: existing.name, type: existing.type } : null,
    );
    return c.json({ deleted: true });
  });

  channelRoutes.post("/test", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const channel = await repos.getNotificationChannel(id, c.get("workspaceId"));
    if (!channel) return c.json({ error: "not_found" }, 404);
    const testPayload = buildTestDeliveryPayload(channel.name);
    const startedAt = Date.now();
    const result = (deps.channelTestSender
      ? await deps.channelTestSender(channel)
      : await channelSender(channel, testPayload)) as ChannelSendResult;
    const durationMs = result.durationMs ?? Math.max(0, Date.now() - startedAt);
    await deliveryRecorder.record({
      workspaceId: channel.workspaceId,
      channelId: channel.id,
      channelName: channel.name,
      channelType: channel.type,
      monitorId: null,
      incidentId: null,
      eventType: "test",
      status: result.ok ? "success" : "failed",
      httpStatus: result.httpStatus ?? null,
      errorMessage: result.ok ? null : (result.errorMessage ?? result.error ?? "delivery_failed"),
      attemptCount: result.attempts ?? (result.ok ? 1 : 0),
      durationMs,
      payload: testPayload,
    });
    await audit(
      c,
      repos,
      "notification_channel.tested",
      { type: "notification_channel", id },
      { name: channel.name, type: channel.type, ok: result.ok },
    );
    // Configuration errors (e.g. no TELEGRAM_BOT_TOKEN / SMTP on the server)
    // are 503 with the error key; the UI renders it verbatim.
    if (!result.ok) {
      const status = result.error === "telegram_not_configured" || result.error === "smtp_not_configured" ? 503 : 502;
      return c.json({ ok: false, error: result.error ?? "delivery_failed" }, status);
    }
    return c.json({ ok: true });
  });

  app.route("/v1/notification-channels/:id", channelRoutes);

  // ---- notification deliveries (readable by all roles; retry is write-only) ----

  app.get("/v1/notification-deliveries", async (c) => {
    const query = listNotificationDeliveriesQuerySchema.safeParse({
      channelId: c.req.query("channelId") || undefined,
      monitorId: c.req.query("monitorId") || undefined,
      incidentId: c.req.query("incidentId") || undefined,
      status: c.req.query("status") || undefined,
      event: c.req.query("event") || undefined,
      limit: c.req.query("limit") || undefined,
      offset: c.req.query("offset") || undefined,
    });
    if (!query.success) {
      return c.json({ error: "invalid_query", details: query.error.flatten() }, 400);
    }
    const { deliveries, hasMore } = await repos.listNotificationDeliveries(
      c.get("workspaceId"),
      {
        channelId: query.data.channelId,
        monitorId: query.data.monitorId,
        incidentId: query.data.incidentId,
        status: query.data.status,
        eventType: query.data.event,
        limit: query.data.limit,
        offset: query.data.offset,
      },
    );
    return c.json({
      deliveries,
      hasMore,
      limit: query.data.limit,
      offset: query.data.offset,
    });
  });

  app.post("/v1/notification-deliveries/:id/retry", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const workspaceId = c.get("workspaceId");
    const delivery = await repos.getNotificationDelivery(id, workspaceId);
    if (!delivery) return c.json({ error: "not_found" }, 404);

    if (retryCooldownMs > 0) {
      const since = new Date(Date.now() - retryCooldownMs);
      if (await repos.hasRecentDeliveryRetry(workspaceId, id, since)) {
        const retryAfterSeconds = Math.ceil(retryCooldownMs / 1000);
        c.header("Retry-After", String(retryAfterSeconds));
        return c.json({ error: "retry_rate_limited", retryAfterSeconds }, 429);
      }
    }

    if (!delivery.channelId) {
      return c.json(
        { error: "channel_deleted", message: "The original notification channel no longer exists." },
        409,
      );
    }
    const channel = await repos.getNotificationChannel(delivery.channelId, workspaceId);
    if (!channel) {
      return c.json(
        { error: "channel_deleted", message: "The original notification channel no longer exists." },
        409,
      );
    }

    const parsedPayload = notificationDeliveryPayloadSchema.safeParse(delivery.payload);
    if (!parsedPayload.success) {
      return c.json(
        { error: "invalid_payload", details: parsedPayload.error.flatten() },
        422,
      );
    }
    const payload = parsedPayload.data as unknown as NotificationDeliveryPayload;

    const startedAt = Date.now();
    const result = await channelSender(channel, payload);
    const durationMs = result.durationMs ?? Math.max(0, Date.now() - startedAt);
    const record = sanitizeDeliveryRecord({
      workspaceId,
      channelId: channel.id,
      channelName: channel.name,
      channelType: channel.type,
      monitorId: delivery.monitorId,
      incidentId: delivery.incidentId,
      eventType: delivery.eventType,
      status: result.ok ? "success" : "failed",
      httpStatus: result.httpStatus ?? null,
      errorMessage: result.ok ? null : (result.errorMessage ?? result.error ?? "delivery_failed"),
      attemptCount: result.attempts ?? (result.ok ? 1 : 0),
      durationMs,
      payload,
      retriedFromId: delivery.id,
    });

    let created = null;
    try {
      created = await repos.insertNotificationDelivery(record);
    } catch (err) {
      // The retry was already sent; recording failure must not hide that.
      routeLogger.warn(
        {
          err: err instanceof Error ? err.message : String(err),
          workspaceId,
          deliveryId: delivery.id,
        },
        "notification delivery retry recording failed",
      );
    }

    await audit(
      c,
      repos,
      "notification_delivery.retried",
      { type: "notification_delivery", id: delivery.id },
      {
        channelId: channel.id,
        channelName: channel.name,
        event: delivery.eventType,
        status: record.status,
        newDeliveryId: created?.id ?? null,
      },
    );

    return c.json({
      ok: result.ok,
      delivery: created,
      ...(result.ok ? {} : { error: result.error ?? "delivery_failed" }),
    });
  });

  // ---- status pages ----
  const incidentRoutes = new Hono<AppEnv>();

  // Idempotent: acknowledging an already-acknowledged incident keeps the
  // original acknowledgedAt/by and returns 200 with the current state.
  incidentRoutes.post("/:incidentId/acknowledge", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    const incidentId = c.req.param("incidentId");
    if (!id || !incidentId) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const incident = await repos.acknowledgeIncident(monitor.id, incidentId, c.get("userId"));
    if (!incident) return c.json({ error: "not_found" }, 404);
    return c.json(incidentWithVisibility(incident));
  });

  /** GET …/incidents/:incidentId — one incident (dashboard postmortem page). */
  incidentRoutes.get("/:incidentId", async (c) => {
    const id = c.req.param("id");
    const incidentId = c.req.param("incidentId");
    if (!id || !incidentId) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const incident = await repos.getIncident(monitor.id, incidentId);
    if (!incident) return c.json({ error: "not_found" }, 404);
    return c.json(incidentWithVisibility(incident));
  });

  incidentRoutes.patch("/:incidentId", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    const incidentId = c.req.param("incidentId");
    if (!id || !incidentId) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const body = updateIncidentSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const existing = await repos.getIncident(monitor.id, incidentId);
    if (!existing) return c.json({ error: "not_found" }, 404);

    const patch: {
      notes?: string | null;
      rootCause?: string | null;
      postmortem?: string | null;
      postmortemPublishedAt?: Date | null;
    } = {};
    const fields: string[] = [];
    if (body.data.notes !== undefined) {
      patch.notes = body.data.notes;
      fields.push("notes");
    }
    if (body.data.rootCause !== undefined) {
      const value = body.data.rootCause === null ? null : body.data.rootCause.trim();
      patch.rootCause = value === "" ? null : value;
      fields.push("rootCause");
    }
    if (body.data.postmortem !== undefined) {
      patch.postmortem =
        body.data.postmortem === null || body.data.postmortem.trim() === ""
          ? null
          : body.data.postmortem;
      fields.push("postmortem");
    }

    const wasPublic = existing.postmortemPublishedAt != null;
    const mergedPostmortem = patch.postmortem !== undefined ? patch.postmortem : existing.postmortem;
    let visibilityAction: "published" | "unpublished" | null = null;
    if (body.data.postmortemVisibility === "public") {
      if (!mergedPostmortem || mergedPostmortem.trim() === "") {
        return c.json(
          {
            error: "postmortem_required",
            details: { fieldErrors: { postmortem: ["postmortem text is required to make it public"] } },
          },
          400,
        );
      }
      if (!wasPublic) {
        patch.postmortemPublishedAt = new Date();
        visibilityAction = "published";
      }
      fields.push("postmortemVisibility");
    } else if (body.data.postmortemVisibility === "private") {
      if (wasPublic) {
        patch.postmortemPublishedAt = null;
        visibilityAction = "unpublished";
      }
      fields.push("postmortemVisibility");
    } else if (patch.postmortem === null && wasPublic) {
      // clearing the postmortem text also makes it private (no dead public link)
      patch.postmortemPublishedAt = null;
      visibilityAction = "unpublished";
    }

    if (Object.keys(patch).length === 0) return c.json(incidentWithVisibility(existing));
    const updated = await repos.updateIncident(monitor.id, incidentId, patch);
    if (!updated) return c.json({ error: "not_found" }, 404);
    const action =
      visibilityAction === "published"
        ? "incident.postmortem_published"
        : visibilityAction === "unpublished"
          ? "incident.postmortem_unpublished"
          : "incident.updated";
    await audit(c, repos, action, { type: "incident", id: incidentId }, {
      fields,
      ...(visibilityAction
        ? { postmortemVisibility: visibilityAction === "published" ? "public" : "private" }
        : {}),
    });
    return c.json(incidentWithVisibility(updated));
  });

  /** GET …/updates — timeline, newest first. Readable by every role. */
  incidentRoutes.get("/:incidentId/updates", async (c) => {
    const id = c.req.param("id");
    const incidentId = c.req.param("incidentId");
    if (!id || !incidentId) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const incident = await repos.getIncident(monitor.id, incidentId);
    if (!incident) return c.json({ error: "not_found" }, 404);
    return c.json(await repos.listIncidentUpdates(incidentId));
  });

  /** POST …/updates — append a timeline update (statuspage-style comms). */
  incidentRoutes.post("/:incidentId/updates", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    const incidentId = c.req.param("incidentId");
    if (!id || !incidentId) return c.json({ error: "invalid_id" }, 400);
    const monitor = await repos.getMonitor(id, c.get("workspaceId"));
    if (!monitor) return c.json({ error: "not_found" }, 404);
    const incident = await repos.getIncident(monitor.id, incidentId);
    if (!incident) return c.json({ error: "not_found" }, 404);
    const body = createIncidentUpdateSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const update = await repos.insertIncidentUpdate({
      incidentId,
      userId: c.get("userId"),
      status: body.data.status,
      message: body.data.message,
    });
    await audit(c, repos, "incident.update_added", { type: "incident", id: incidentId }, { status: body.data.status });
    return c.json(update, 201);
  });

  monitorRoutes.route("/incidents", incidentRoutes);

  app.route("/v1/monitors/:id", monitorRoutes);

  // ---- incident update templates (workspace-scoped quick-pick wording) ----

  app.get("/v1/incident-templates", async (c) => {
    return c.json(await repos.listIncidentTemplates(c.get("workspaceId")));
  });

  /** Built-in starter suggestions (not stored until added via POST). */
  app.get("/v1/incident-templates/suggestions", (c) => {
    return c.json(STARTER_INCIDENT_TEMPLATES);
  });

  app.post("/v1/incident-templates", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const body = createIncidentTemplateSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const workspaceId = c.get("workspaceId");
    const existing = await repos.getIncidentTemplateByName(workspaceId, body.data.name);
    if (existing) return c.json({ error: "name_taken" }, 409);
    const template = await repos.insertIncidentTemplate({
      workspaceId,
      name: body.data.name,
      defaultStatus: body.data.defaultStatus,
      message: body.data.message,
    });
    await audit(c, repos, "incident_template.created", { type: "incident_template", id: template.id }, {
      name: template.name,
      defaultStatus: template.defaultStatus,
    });
    return c.json(template, 201);
  });

  app.patch("/v1/incident-templates/:id", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const existing = await repos.getIncidentTemplate(id, c.get("workspaceId"));
    if (!existing) return c.json({ error: "not_found" }, 404);
    const body = updateIncidentTemplateSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    if (body.data.name !== undefined && body.data.name !== existing.name) {
      const duplicate = await repos.getIncidentTemplateByName(c.get("workspaceId"), body.data.name);
      if (duplicate && duplicate.id !== id) return c.json({ error: "name_taken" }, 409);
    }
    const updated = await repos.updateIncidentTemplate(id, c.get("workspaceId"), body.data);
    if (!updated) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "incident_template.updated", { type: "incident_template", id }, {
      name: updated.name,
      fields: Object.keys(body.data),
    });
    return c.json(updated);
  });

  app.delete("/v1/incident-templates/:id", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const existing = await repos.getIncidentTemplate(id, c.get("workspaceId"));
    if (!existing) return c.json({ error: "not_found" }, 404);
    const deleted = await repos.deleteIncidentTemplate(id, c.get("workspaceId"));
    if (!deleted) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "incident_template.deleted", { type: "incident_template", id }, {
      name: existing.name,
    });
    return c.json({ deleted: true });
  });

  // ---- public: heartbeat (push) endpoint — authless, token in the URL ----

  // uuid guard: the lookup hits a uuid column — a malformed token must 404,
  // not blow up the driver with an invalid-input error (no enumeration hints).
  const PUSH_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  /**
   * Heartbeat from the monitored job itself (dead-man's switch). Records an ok
   * check (responseTimeMs null; optional operator note via ?msg= or JSON body)
   * and the event-specific monitor timestamp patch. `?event=start` (or JSON
   * `{event:"start"}`) begins a run; `finish` and the legacy no-event ping both
   * complete it (backwards compatible). Deliberately does NOT touch
   * status/incidents: the worker's expiry evaluation (claimLatePushMonitors)
   * picks the event up on the next tick and applies transitions through the
   * same notification path as every other monitor type. Unknown tokens 404
   * with the generic body.
   */
  app.on(["GET", "POST"], "/v1/push/:token", async (c) => {
    const token = c.req.param("token") ?? "";
    if (!PUSH_TOKEN_RE.test(token)) return c.json({ error: "not_found" }, 404);
    const monitor = await repos.getMonitorByPushToken(token);
    if (!monitor) return c.json({ error: "not_found" }, 404);

    // Optional JSON body on POST ({"event":"start"|"finish","msg":"..."}).
    // Query parameters take precedence when both are supplied.
    let bodyEvent: unknown;
    let bodyMsg: unknown;
    if (c.req.method === "POST") {
      const body = await c.req.json().catch(() => null);
      if (body && typeof body === "object" && !Array.isArray(body)) {
        bodyEvent = (body as { event?: unknown }).event;
        bodyMsg = (body as { msg?: unknown }).msg;
      }
    }
    const parsedEvent = normalizePushEvent(c.req.query("event") ?? bodyEvent);
    if (!parsedEvent.ok) {
      return c.json({ error: "invalid_event", message: parsedEvent.error }, 400);
    }
    const rawMsg = c.req.query("msg") ?? (typeof bodyMsg === "string" ? bodyMsg : null);
    const msg = rawMsg ? rawMsg.slice(0, 500) : null;
    const patch = await repos.recordPushEvent(monitor, parsedEvent.event, msg);
    const lastPushedAt = patch.lastPushedAt ?? monitor.lastPushedAt;
    // status as of this ping; the worker applies transitions asynchronously
    return c.json({
      ok: true,
      event: parsedEvent.event,
      status: monitor.status,
      lastPushedAt: lastPushedAt ? lastPushedAt.toISOString() : null,
      ...(patch.lastStartedAt ? { lastStartedAt: patch.lastStartedAt.toISOString() } : {}),
      ...(patch.lastFinishedAt ? { lastFinishedAt: patch.lastFinishedAt.toISOString() } : {}),
      ...(patch.lastDurationMs !== undefined ? { durationMs: patch.lastDurationMs } : {}),
    });
  });

  // ---- status pages ----

  app.post("/v1/status-pages", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const body = createStatusPageSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }

    const slug = body.data.slug ?? (await generateUniqueSlug(repos, body.data.name));
    const existing = await repos.getStatusPageBySlug(slug);
    if (existing) return c.json({ error: "slug_taken" }, 409);

    if (!(await repos.ownsMonitors(c.get("workspaceId"), body.data.monitorIds))) {
      return c.json({ error: "monitor_not_owned" }, 403);
    }

    const page = await repos.insertStatusPage({
      workspaceId: c.get("workspaceId"),
      createdBy: c.get("userId"),
      slug,
      name: body.data.name,
      ...(body.data.autoAnnounceMaintenance !== undefined
        ? { autoAnnounceMaintenance: body.data.autoAnnounceMaintenance }
        : {}),
      ...(body.data.theme ? { theme: body.data.theme } : {}),
      ...(body.data.themeMode ? { themeMode: body.data.themeMode } : {}),
    });
    await repos.setStatusPageMonitors(page.id, body.data.monitorIds);
    await audit(c, repos, "status_page.created", { type: "status_page", id: page.id }, {
      name: page.name,
      slug: page.slug,
    });
    return c.json({ ...page, monitorIds: body.data.monitorIds }, 201);
  });

  app.get("/v1/status-pages", async (c) => {
    const pages = await repos.listStatusPages(c.get("workspaceId"));
    return c.json(
      await Promise.all(
        pages.map(async (page) => ({
          ...page,
          monitorIds: await repos.listStatusPageMonitorIds(page.id),
          monitorOverrides: (await repos.listStatusPageMonitors(page.id)).map((row) => ({
            monitorId: row.monitorId,
            displayName: row.displayName ?? null,
            description: row.description ?? null,
          })),
          groups: await repos.listStatusPageGroups(page.id),
        })),
      ),
    );
  });

  app.get("/v1/status-pages/:id", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);

    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);
    return c.json({
      ...page,
      monitorIds: await repos.listStatusPageMonitorIds(page.id),
      monitorOverrides: (await repos.listStatusPageMonitors(page.id)).map((row) => ({
        monitorId: row.monitorId,
        displayName: row.displayName ?? null,
        description: row.description ?? null,
      })),
      groups: await repos.listStatusPageGroups(page.id),
    });
  });

  app.delete("/v1/status-pages/:id", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);

    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    await repos.deleteStatusPage(id, c.get("workspaceId"));
    await audit(c, repos, "status_page.deleted", { type: "status_page", id }, {
      name: page.name,
      slug: page.slug,
    });
    return c.json({ deleted: true });
  });

  app.patch("/v1/status-pages/:id", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const body = updateStatusPageSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }

    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    // Validate component-group assignments and monitor overrides before any
    // write: each monitor must be on the page after the monitorIds update
    // (when present) and each groupId must be a group of this page (null =
    // ungroup).
    const assignments = body.data.assignments;
    const monitorOverrides = body.data.monitorOverrides;
    if (assignments || monitorOverrides) {
      const pageMonitorIds = body.data.monitorIds ?? (await repos.listStatusPageMonitorIds(id));
      const onPage = new Set(pageMonitorIds);
      if (assignments) {
        const groupIds = new Set((await repos.listStatusPageGroups(id)).map((g) => g.id));
        if (assignments.some((a) => !onPage.has(a.monitorId))) {
          return c.json({ error: "monitor_not_on_page" }, 400);
        }
        if (assignments.some((a) => a.groupId !== null && !groupIds.has(a.groupId))) {
          return c.json({ error: "group_not_found" }, 400);
        }
      }
      if (monitorOverrides?.some((o) => !onPage.has(o.monitorId))) {
        return c.json({ error: "monitor_not_on_page" }, 400);
      }
    }

    // Shared ordering: one sequence covers groups and monitors, so a group can
    // sit between loose monitors on the public page. Validated up front so a
    // bad payload never leaves a half-applied save; written after the monitors
    // because setStatusPageMonitors rewrites their positions in one go.
    let orderPlan: { monitorPositions: Map<string, number>; groupPositions: Map<string, number> } | null = null;
    if (body.data.order) {
      const pageMonitorIds = body.data.monitorIds ?? (await repos.listStatusPageMonitorIds(id));
      const pageGroups = await repos.listStatusPageGroups(id);
      const groupIds = new Set(pageGroups.map((g) => g.id));
      const onPage = new Set(pageMonitorIds);
      const seen = new Set<string>();
      for (const itemId of body.data.order) {
        if (!onPage.has(itemId) && !groupIds.has(itemId)) return c.json({ error: "invalid_order" }, 400);
        if (seen.has(itemId)) return c.json({ error: "invalid_order" }, 400);
        seen.add(itemId);
      }

      const orderedIds = [...body.data.order];
      const ensure = (ids: string[]) => {
        for (const itemId of ids) {
          if (!seen.has(itemId)) {
            seen.add(itemId);
            orderedIds.push(itemId);
          }
        }
      };
      // grouped monitors follow their group so member order survives the save
      const groupOf = new Map((await repos.listStatusPageMonitors(id)).map((r) => [r.monitorId, r.groupId]));
      for (const a of assignments ?? []) groupOf.set(a.monitorId, a.groupId);
      for (const groupId of pageGroups.map((g) => g.id)) {
        ensure(pageMonitorIds.filter((monitorId) => groupOf.get(monitorId) === groupId));
      }
      ensure(pageMonitorIds);
      ensure(pageGroups.map((g) => g.id));

      const monitorPositions = new Map<string, number>();
      const groupPositions = new Map<string, number>();
      orderedIds.forEach((itemId, index) => {
        if (groupIds.has(itemId)) groupPositions.set(itemId, index);
        else monitorPositions.set(itemId, index);
      });
      orderPlan = { monitorPositions, groupPositions };
    }

    if (body.data.monitorIds) {
      if (!(await repos.ownsMonitors(c.get("workspaceId"), body.data.monitorIds))) {
        return c.json({ error: "monitor_not_owned" }, 403);
      }
      // Assignments and overrides ride the same save: join rows are
      // (re)inserted with their component group, display position and public
      // overrides in one write.
      if (monitorOverrides) {
        await repos.setStatusPageMonitors(id, body.data.monitorIds, assignments, monitorOverrides);
      } else if (assignments) {
        await repos.setStatusPageMonitors(id, body.data.monitorIds, assignments);
      } else {
        await repos.setStatusPageMonitors(id, body.data.monitorIds);
      }
    }
    if (assignments && !body.data.monitorIds) {
      await repos.assignStatusPageMonitors(id, assignments);
    }
    if (monitorOverrides && !body.data.monitorIds) {
      await repos.updateStatusPageMonitorOverrides(id, monitorOverrides);
    }
    if (orderPlan) {
      await repos.setStatusPageItemPositions(id, orderPlan.monitorPositions, orderPlan.groupPositions);
    }

    const {
      monitorIds: _monitorIds,
      monitorOverrides: _monitorOverrides,
      assignments: _assignments,
      order: _order,
      ...branding
    } = body.data;
    // Relational-only saves (assignments/order/overrides) carry no branding
    // columns; skip the table update instead of calling Drizzle `.set({})`.
    const brandingKeys = Object.keys(branding);
    const updated =
      brandingKeys.length > 0
        ? await repos.updateStatusPage(id, c.get("workspaceId"), branding)
        : page;
    if (!updated) return c.json({ error: "not_found" }, 404);
    const changes = brandingKeys;
    if (body.data.monitorIds) changes.push("monitorIds");
    if (body.data.monitorOverrides) changes.push("monitorOverrides");
    await audit(c, repos, "status_page.updated", { type: "status_page", id }, {
      name: updated.name,
      changes,
    });
    return c.json({
      ...updated,
      monitorIds: await repos.listStatusPageMonitorIds(id),
      monitorOverrides: (await repos.listStatusPageMonitors(id)).map((row) => ({
        monitorId: row.monitorId,
        displayName: row.displayName ?? null,
        description: row.description ?? null,
      })),
      groups: await repos.listStatusPageGroups(id),
    });
  });

  // ---- status page logo (branding) ----

  app.post("/v1/status-pages/:id/logo", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    if (!storage) return c.json({ error: "storage_not_configured" }, 503);

    const body = await c.req.parseBody().catch(() => null);
    const file = body?.file;
    if (!(file instanceof File)) {
      return c.json({ error: "invalid_file" }, 400);
    }
    if (file.size === 0 || file.size > LOGO_MAX_BYTES) {
      return c.json({ error: "file_too_large" }, 413);
    }

    const key = logoKey(id, file.type || "application/octet-stream");
    if (!key) {
      return c.json({ error: "unsupported_file_type" }, 400);
    }

    const previousKey = page.logoUrl ? keyFromUrl(deps.r2Config ?? null, page.logoUrl) : null;
    await storage.put(key, new Uint8Array(await file.arrayBuffer()), file.type);
    if (previousKey && previousKey !== key) {
      await storage.delete(previousKey).catch(() => undefined); // best effort cleanup
    }

    const logoUrl = publicUrlFor(deps.r2Config ?? null, key);
    const updated = await repos.updateStatusPage(id, c.get("workspaceId"), { logoUrl });
    return c.json({ logoUrl: updated?.logoUrl ?? logoUrl }, 201);
  });

  app.delete("/v1/status-pages/:id/logo", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    const previousKey = page.logoUrl ? keyFromUrl(deps.r2Config ?? null, page.logoUrl) : null;
    if (previousKey && storage) {
      await storage.delete(previousKey).catch(() => undefined);
    }
    await repos.updateStatusPage(id, c.get("workspaceId"), { logoUrl: null });
    return c.json({ deleted: true });
  });

  // ---- custom domains for status pages ----

  const domainRoutes = new Hono<AppEnv>();

  domainRoutes.get("/", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);
    return c.json(await repos.listDomains(id));
  });

  domainRoutes.post("/", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    const body = createStatusPageDomainSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const normalized = normalizeDomain(body.data.domain);
    if (!normalized) {
      return c.json({ error: "invalid_domain" }, 400);
    }

    const existingByHost = await repos.getDomainByHost(normalized);
    if (existingByHost) {
      return c.json({ error: "domain_in_use" }, 409);
    }
    const existing = (await repos.listDomains(id)).find((d) => d.domain === normalized);
    if (existing) {
      return c.json({ error: "domain_already_added" }, 409);
    }

    const domain = await repos.insertDomain({
      statusPageId: id,
      domain: normalized,
      verificationToken: generateVerificationToken(),
    });
    return c.json(domain, 201);
  });

  domainRoutes.post("/:domainId/verify", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    const domainId = c.req.param("domainId");
    if (!id || !domainId) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    const domain = await repos.getDomainById(domainId);
    if (!domain || domain.statusPageId !== id) return c.json({ error: "not_found" }, 404);

    const result = await checkDomainOwnership(domain.domain, domain.verificationToken, deps.dnsResolver ?? defaultResolver);
    await repos.updateDomainVerification(domainId, {
      status: result.verified ? "verified" : "failed",
      lastError: result.error,
      verifiedAt: result.verified ? new Date() : null,
    });
    return c.json({ verified: result.verified, error: result.error });
  });

  domainRoutes.delete("/:domainId", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    const domainId = c.req.param("domainId");
    if (!id || !domainId) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);
    const deleted = await repos.deleteDomain(domainId, id);
    if (!deleted) return c.json({ error: "not_found" }, 404);
    return c.json({ deleted: true });
  });

  app.route("/v1/status-pages/:id/domains", domainRoutes);

  // ---- status page subscribers (dashboard administration; no tokens exposed) ----
  app.route(
    "/v1/status-pages/:id/subscribers",
    createSubscriberRoutes(repos, {
      mailer,
      statuspagePublicUrl: deps.statuspagePublicUrl ?? null,
      resendLimiter,
    }),
  );

  // ---- component groups for status pages ----

  const groupRoutes = new Hono<AppEnv>();

  groupRoutes.get("/", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);
    return c.json(await repos.listStatusPageGroups(id));
  });

  groupRoutes.post("/", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    const body = createStatusPageGroupSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }

    // append at the very end: one past the highest group/monitor position
    const [existing, pageMonitors] = await Promise.all([
      repos.listStatusPageGroups(id),
      repos.listStatusPageMonitors(id),
    ]);
    const highest = Math.max(-1, ...existing.map((g) => g.position), ...pageMonitors.map((m) => m.position));
    const position = highest + 1;
    const group = await repos.insertStatusPageGroup({ statusPageId: id, name: body.data.name, position });
    await audit(c, repos, "status_page_group.created", { type: "status_page_group", id: group.id }, {
      name: group.name,
      statusPageId: id,
    });
    return c.json(group, 201);
  });

  // full permutation reorder — must come before /:groupId matching
  groupRoutes.post("/reorder", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    const body = reorderStatusPageGroupsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }

    const existing = await repos.listStatusPageGroups(id);
    const byId = new Map(existing.map((g) => [g.id, g]));
    const unique = new Set(body.data.groupIds);
    // must be a full permutation: every group exactly once
    if (
      body.data.groupIds.length !== existing.length ||
      unique.size !== body.data.groupIds.length ||
      !body.data.groupIds.every((gid) => byId.has(gid))
    ) {
      return c.json({ error: "group_ids_must_be_permutation" }, 400);
    }

    await repos.reorderStatusPageGroups(id, body.data.groupIds);
    await audit(c, repos, "status_page_group.reordered", { type: "status_page", id }, {
      count: body.data.groupIds.length,
    });
    return c.json({ ok: true });
  });

  groupRoutes.patch("/:groupId", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    const groupId = c.req.param("groupId");
    if (!id || !groupId) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    const body = updateStatusPageGroupSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }

    const updated = await repos.updateStatusPageGroup(id, groupId, { name: body.data.name! });
    if (!updated) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "status_page_group.updated", { type: "status_page_group", id: groupId }, {
      name: updated.name,
      changes: Object.keys(body.data),
    });
    return c.json(updated);
  });

  groupRoutes.delete("/:groupId", async (c) => {
    if (!canWrite(c.get("role"))) return c.json({ error: "forbidden" }, 403);
    const id = c.req.param("id");
    const groupId = c.req.param("groupId");
    if (!id || !groupId) return c.json({ error: "invalid_id" }, 400);
    const page = await repos.getStatusPageById(id);
    if (!page || page.workspaceId !== c.get("workspaceId")) return c.json({ error: "not_found" }, 404);

    const deleted = await repos.deleteStatusPageGroup(id, groupId);
    if (!deleted) return c.json({ error: "not_found" }, 404);
    await audit(c, repos, "status_page_group.deleted", { type: "status_page_group", id: groupId }, {
      statusPageId: id,
    });
    return c.json({ deleted: true });
  });

  app.route("/v1/status-pages/:id/groups", groupRoutes);

  // ---- public: status page by slug + custom host lookup (no auth) ----

  app.get("/v1/public/status-pages/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (!slug) return c.json({ error: "invalid_slug" }, 400);
    const page = await repos.getStatusPageBySlug(slug);
    if (!page) return c.json({ error: "not_found" }, 404);

    const rows = await repos.listStatusPageMonitors(page.id);
    const monitorIds = rows.map((r) => r.monitorId);
    const monitorOverrides = buildMonitorOverrideMap(rows);
    const monitorsStatus = await Promise.all(monitorIds.map((id) => publicStatus(id)));
    // upcoming maintenance occurrences (weekly templates projected forward);
    // empty when the workspace toggle is off
    const upcomingMaintenance = page.showUpcomingMaintenance
      ? await repos.listUpcomingMaintenance(page.workspaceId, monitorIds)
      : [];
    const groups = await repos.listStatusPageGroups(page.id);
    const statusById = new Map(
      monitorsStatus.map((m) => [m.id, { status: m.status, isInMaintenance: m.isInMaintenance }]),
    );

    return c.json({
      slug: page.slug,
      name: page.name,
      // branding is optional — the statuspage app falls back to defaults
      logoUrl: page.logoUrl,
      accentColor: page.accentColor,
      backgroundColor: page.backgroundColor,
      // announcement banner (null = hidden)
      announcement: page.announcement,
      showUpcomingMaintenance: page.showUpcomingMaintenance,
      autoAnnounceMaintenance: page.autoAnnounceMaintenance ?? true,
      // visual theme + appearance override (system | light | dark)
      theme: page.theme ?? DEFAULT_STATUS_PAGE_THEME,
      themeMode: page.themeMode ?? DEFAULT_STATUS_PAGE_THEME_MODE,
      upcomingMaintenance,
      monitors: monitorsStatus.map((m, i) => ({
        ...m,
        groupId: rows[i]?.groupId ?? null,
        position: rows[i]?.position ?? i,
        displayName: monitorOverrides.get(m.id)?.displayName ?? null,
        description: monitorOverrides.get(m.id)?.description ?? null,
      })),
      // component groups in display order; members in page order. Positions
      // share one sequence with the monitors so the two can interleave.
      groups: groups.map((g) => {
        const memberIds = rows
          .map((r, i) => (r.groupId === g.id ? monitorIds[i] : null))
          .filter((mid): mid is string => mid !== null);
        return {
          id: g.id,
          name: g.name,
          position: g.position,
          monitorIds: memberIds,
          status: deriveGroupStatus(
            memberIds
              .map((mid) => statusById.get(mid))
              .filter((s): s is { status: string; isInMaintenance: boolean } => Boolean(s)),
          ),
        };
      }),
    });
  });

  /**
   * Public history endpoint: 90 days of daily uptime per monitor plus
   * paginated incidents (newest first). Authless, like the status endpoint.
   */
  app.get("/v1/public/status-pages/:slug/history", async (c) => {
    const slug = c.req.param("slug");
    if (!slug) return c.json({ error: "invalid_slug" }, 400);

    const pageParam = Number(c.req.query("page") ?? "1");
    if (!Number.isInteger(pageParam) || pageParam < 1 || pageParam > 10_000) {
      return c.json({ error: "invalid_page" }, 400);
    }

    const page = await repos.getStatusPageBySlug(slug);
    if (!page) return c.json({ error: "not_found" }, 404);

    const [monitorIds, rows] = await Promise.all([
      repos.listStatusPageMonitorIds(page.id),
      repos.listStatusPageMonitors(page.id),
    ]);
    const monitorOverrides = buildMonitorOverrideMap(rows);
    const [monitors, incidentPage, maintenance] = await Promise.all([
      Promise.all(
        monitorIds.map(async (id) => {
          const { name, daily } = await repos.getMonitorDailyUptime(id, HISTORY_DAYS);
          const withData = daily.filter((d) => d.total > 0);
          const total = withData.reduce((sum, d) => sum + d.total, 0);
          const ok = withData.reduce((sum, d) => sum + d.ok, 0);
          return {
            id,
            name: effectiveMonitorName(id, name, monitorOverrides),
            daily,
            uptime90d: total > 0 ? Math.round((ok / total) * 1000) / 10 : null,
          };
        }),
      ),
      repos.listPublicIncidents(monitorIds, HISTORY_PAGE_SIZE, (pageParam - 1) * HISTORY_PAGE_SIZE),
      (page.autoAnnounceMaintenance ?? true)
        ? repos.listPublicMaintenanceNotices(page.workspaceId, monitorIds, 20)
        : Promise.resolve([]),
    ]);

    return c.json({
      slug: page.slug,
      name: page.name,
      monitors,
      maintenance,
      incidents: {
        items: applyMonitorNameOverrides(incidentPage.incidents, monitorOverrides),
        page: pageParam,
        pageSize: HISTORY_PAGE_SIZE,
        hasMore: incidentPage.hasMore,
      },
    });
  });

  /**
   * Public postmortem content page payload. Serves the full Markdown body only
   * for PUBLIC postmortems on incidents of monitors published on the page;
   * private/absent postmortems and incidents from other monitors 404.
   */
  app.get("/v1/public/status-pages/:slug/postmortems/:incidentId", async (c) => {
    const slug = c.req.param("slug");
    const incidentId = c.req.param("incidentId");
    if (!slug) return c.json({ error: "invalid_slug" }, 400);
    if (!UUID_RE.test(incidentId)) return c.json({ error: "not_found" }, 404);

    const page = await repos.getStatusPageBySlug(slug);
    if (!page) return c.json({ error: "not_found" }, 404);

    const monitorIds = await repos.listStatusPageMonitorIds(page.id);
    const postmortem = await repos.getPublicPostmortem(monitorIds, incidentId);
    if (!postmortem) return c.json({ error: "not_found" }, 404);

    return c.json({
      slug: page.slug,
      pageName: page.name,
      logoUrl: page.logoUrl,
      accentColor: page.accentColor,
      backgroundColor: page.backgroundColor,
      ...postmortem,
    });
  });

  /**
   * Public RSS 2.0 feed: the 30 most recent incidents (open + resolved)
   * alongside published maintenance notices, their timeline updates, the page
   * announcement and active/upcoming maintenance windows. Authless. 404
   * (JSON) for unknown slugs.
   */
  app.get("/v1/public/status-pages/:slug/feed", async (c) => {
    const slug = c.req.param("slug");
    if (!slug) return c.json({ error: "invalid_slug" }, 400);

    const page = await repos.getStatusPageBySlug(slug);
    if (!page) return c.json({ error: "not_found" }, 404);

    const input = await loadPublicFeedInput(repos, page, deps.statuspagePublicUrl ?? null);
    const xml = buildStatusFeedRss(input);
    return new Response(xml, {
      headers: feedHeaders(RSS_CONTENT_TYPE),
    });
  });

  /**
   * Public Atom 1.0 feed: same enriched entries as the RSS feed with stable
   * URN ids and RFC 3339 dates. Authless. 404 (JSON) for unknown slugs.
   */
  app.get("/v1/public/status-pages/:slug/atom", async (c) => {
    const slug = c.req.param("slug");
    if (!slug) return c.json({ error: "invalid_slug" }, 400);

    const page = await repos.getStatusPageBySlug(slug);
    if (!page) return c.json({ error: "not_found" }, 404);

    const input = await loadPublicFeedInput(repos, page, deps.statuspagePublicUrl ?? null);
    const xml = buildStatusFeedAtom(input);
    return new Response(xml, {
      headers: feedHeaders(ATOM_CONTENT_TYPE),
    });
  });

  /**
   * Public embeddable SVG status badge. Authless. Plain-text 404 for unknown
   * slugs (image context — no JSON). Query: ?style=flat|flat-square|plastic
   * and ?uptime=24h|7d|90d. Cached 5 minutes at the edge/browser.
   */
  app.get("/v1/public/status-pages/:slug/badge.svg", async (c) => {
    const slug = c.req.param("slug");
    const page = slug ? await repos.getStatusPageBySlug(slug) : null;
    if (!page) {
      return new Response("Not found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const monitorIds = await repos.listStatusPageMonitorIds(page.id);
    const monitorsStatus = await Promise.all(monitorIds.map((id) => publicStatus(id)));

    const uptimeWindow = parseBadgeUptime(c.req.query("uptime"));
    let uptime: BadgeUptime | null = null;
    if (uptimeWindow === "24h") {
      const percent = averageUptime(monitorsStatus.map((m) => m.uptime24h));
      if (percent !== null) uptime = { window: "24h", percent };
    } else if (uptimeWindow) {
      const percent = await badgeUptimePercent(repos, monitorIds, uptimeWindow);
      if (percent !== null) uptime = { window: uptimeWindow, percent };
    }

    const svg = buildStatusBadgeSvg({
      style: parseBadgeStyle(c.req.query("style")),
      pageName: page.name,
      status: aggregateBadgeStatus(monitorsStatus),
      accentColor: page.accentColor,
      uptime,
    });
    return new Response(svg, {
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": "public, max-age=300",
      },
    });
  });

  // public logo/file proxy for private R2 buckets (used when R2_PUBLIC_BASE_URL is unset)
  app.get("/v1/public/files/*", async (c) => {
    if (!storage) return c.json({ error: "not_found" }, 404);
    const path = c.req.path.slice("/v1/public/files/".length);
    if (!path.startsWith("status-pages/") || path.includes("..")) {
      return c.json({ error: "not_found" }, 404);
    }
    const object = await storage.get(path).catch(() => null);
    if (!object) return c.json({ error: "not_found" }, 404);
    const headers = new Headers({ "cache-control": "public, max-age=3600" });
    if (object.contentType) headers.set("content-type", object.contentType);
    return new Response(object.body as ReadableStream, { headers });
  });

  app.get("/v1/public/domains/:host", async (c) => {
    const host = normalizeDomain(c.req.param("host") ?? "");
    if (!host) return c.json({ error: "invalid_host" }, 400);
    const domain = await repos.getDomainByHost(host);
    if (!domain) return c.json({ error: "not_found" }, 404);
    const page = await repos.getStatusPageById(domain.statusPageId);
    if (!page) return c.json({ error: "not_found" }, 404);
    return c.json({ slug: page.slug, name: page.name });
  });

  // ---- public subscriptions (double opt-in, authless) ----

  /** Uuid shape guard for subscription token URLs (same shape as PUSH_TOKEN_RE). */
  const SUBSCRIBER_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  app.post("/v1/public/status-pages/:slug/subscribe", async (c) => {
    const ip = clientIp(c);
    const decision = await subscribeLimiter.consume(`ip:${ip}`);
    if (!decision.allowed) {
      routeLogger.warn(
        { ip, slug: c.req.param("slug") },
        "subscribe rate limited",
      );
      return rateLimitedResponse(c, decision);
    }
    const body = subscribeSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body" }, 400);
    const page = await repos.getStatusPageBySlug(c.req.param("slug") ?? "");
    if (!page) return c.json({ error: "not_found" }, 404);
    // Suppressed addresses still get the same generic 202 — never reveal state.
    if (await repos.isEmailSuppressed?.(page.workspaceId, body.data.email)) {
      return c.json({ ok: true }, 202);
    }
    const token = crypto.randomUUID();
    await repos.upsertSubscriber({ statusPageId: page.id, email: body.data.email, token });
    const base = deps.statuspagePublicUrl ?? null;
    const confirmUrl = subscriptionUrl(base, token, "confirm");
    if (confirmUrl) {
      // base is set (confirmUrl built from it) → both URLs are absolute strings
      const unsubscribeUrl = subscriptionUrl(base, token, "unsubscribe") as string;
      const message = subscribeEmailMessage({
        pageName: page.name,
        pageUrl: publicPageUrl(base, page.slug),
        confirmUrl,
        unsubscribeUrl,
      });
      const sent = await sendSubscriptionConfirmation(deps.mailer ?? null, body.data.email, message, async () => {
        if (!repos.addEmailSuppression) return;
        await repos.addEmailSuppression({
          workspaceId: page.workspaceId,
          email: body.data.email,
          reason: "hard_bounce",
          createdBy: null,
        });
      });
      if (!sent && deps.mailer) routeLogger.warn({ ip, slug: page.slug }, "subscriber confirmation e-mail failed to send");
    }
    // Generic response: identical whether the e-mail is new, already
    // subscribed, or unconfirmed — never reveal subscription state.
    return c.json({ ok: true }, 202);
  });

  app.get("/v1/public/subscriptions/:token/confirm", async (c) => {
    const token = c.req.param("token") ?? "";
    if (!SUBSCRIBER_TOKEN_RE.test(token)) return c.json({ error: "not_found" }, 404);
    const result = await repos.confirmSubscriberByToken(token);
    if (!result.subscriber) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true, state: result.state });
  });

  app.post("/v1/public/subscriptions/:token/unsubscribe", async (c) => {
    const token = c.req.param("token") ?? "";
    if (!SUBSCRIBER_TOKEN_RE.test(token)) return c.json({ error: "not_found" }, 404);
    const subscriber = await repos.unsubscribeSubscriberByToken(token);
    if (!subscriber) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  // ---- notifications (in-app bell; own events only) ----

  app.get("/v1/notifications", async (c) => {
    const unread = c.req.query("unread") === "true";
    const rawLimit = c.req.query("limit");
    const parsedLimit = rawLimit ? Number(rawLimit) : Number.NaN;
    const limit = Number.isFinite(parsedLimit) ? parsedLimit : undefined;
    const beforeParam = c.req.query("before");
    const before = beforeParam ? new Date(beforeParam) : undefined;
    const { events, hasMore } = await repos.listUserEvents(c.get("userId"), {
      unread,
      limit,
      before: before && !Number.isNaN(before.getTime()) ? before : undefined,
    });
    return c.json({ events, hasMore });
  });

  app.get("/v1/notifications/unread-count", async (c) => {
    const count = await repos.countUnreadUserEvents(c.get("userId"));
    return c.json({ count });
  });

  // register read-all BEFORE :id/read so the literal path isn't shadowed
  app.post("/v1/notifications/read-all", async (c) => {
    const count = await repos.markAllUserEventsRead(c.get("userId"));
    return c.json({ ok: true, count });
  });

  app.post("/v1/notifications/:id/read", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    const marked = await repos.markUserEventRead(id, c.get("userId"));
    if (!marked) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  return app;
}

/**
 * Loads and projects everything a public syndication feed needs: effective
 * monitor names (per-page overrides applied), the last 30 incidents with
 * timeline updates, active/upcoming maintenance (upcoming follows the page's
 * showUpcomingMaintenance toggle) and the page announcement.
 */
async function loadPublicFeedInput(
  repos: Repos,
  page: StatusPage,
  publicUrlBase: string | null,
): Promise<FeedInput> {
  const [monitorIds, rows, windows] = await Promise.all([
    repos.listStatusPageMonitorIds(page.id),
    repos.listStatusPageMonitors(page.id),
    repos.listMaintenanceWindows(page.workspaceId),
  ]);
  const overrides = buildMonitorOverrideMap(rows);
  const [{ incidents }, maintenance] = await Promise.all([
    repos.listPublicIncidents(monitorIds, FEED_LIMIT, 0),
    (page.autoAnnounceMaintenance ?? true)
      ? repos.listPublicMaintenanceNotices(page.workspaceId, monitorIds, FEED_LIMIT)
      : Promise.resolve([]),
  ]);
  const now = new Date();
  return {
    pageName: page.name,
    slug: page.slug,
    publicUrlBase,
    incidents: applyMonitorNameOverrides(incidents, overrides),
    maintenance,
    occurrences: listMaintenanceOccurrences(windows, monitorIds, now, {
      includeUpcoming: page.showUpcomingMaintenance === true,
      upcomingLimit: 5,
      activeLimit: 10,
    }),
    announcement: page.announcement ?? null,
    announcementAt: page.createdAt ? page.createdAt.toISOString() : null,
    now,
  };
}

async function generateUniqueSlug(repos: Repos, name: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "status";
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    if (!(await repos.getStatusPageBySlug(candidate))) return candidate;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}
