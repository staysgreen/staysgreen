import { headers as nextHeaders } from "next/headers";
import { getSessionToken, getWorkspaceId } from "./session";
import { resolveForwardedClientIp } from "./security";
import type { HttpAssertionPayload } from "./assertions";

export const API_URL = process.env.API_URL ?? "http://localhost:3000";

export type MonitorType =
  | "http"
  | "tcp"
  | "ping"
  | "ssl"
  | "dns"
  | "push"
  | "grpc"
  | "websocket"
  | "whois"
  | "smtp";

export interface Monitor {
  id: string;
  name: string;
  type: MonitorType;
  target: string;
  port: number | null;
  intervalSeconds: number;
  timeoutSeconds: number;
  /** Consecutive failures required before the monitor flips to "down". */
  failureThreshold: number;
  /**
   * Distinct fresh regions that must fail before the monitor flips down.
   * Default 1; push monitors are region-less and stay 1.
   */
  minFailedRegions: number;
  /** Consecutive failed checks so far (reset by any successful check). */
  consecutiveFailures: number;
  /** Response time (ms) above which a successful check counts as slow; null = disabled. */
  responseTimeThresholdMs: number | null;
  /** Consecutive slow checks required before the monitor flips to "degraded" (1–10). */
  responseTimeThresholdConsecutive: number;
  /** Consecutive slow-but-successful checks so far (persisted by the worker). */
  consecutiveSlow: number;
  status: "up" | "degraded" | "down" | "paused" | "pending";
  slackWebhookUrl: string | null;
  telegramChatId: string | null;
  /** Legacy flat fields still supported during the channels transition. */
  notifyEmail: string | null;
  /** Relational notification channels linked to this monitor. */
  notificationChannelIds?: string[];
  /** Active snooze (null = not snoozed; expired timestamps resume automatically). */
  snoozedUntil: string | null;
  snoozedAt: string | null;
  snoozedBy: string | null;
  snoozeReason: string | null;
  /** Re-notify unacknowledged incidents every N minutes (null = off). */
  alertReminderMinutes: number | null;
  /** Max reminders per incident (1-10, default 3). */
  maxReminders: number;
  /** Workspace channel notified with the first reminder (null = none). */
  escalationChannelId: string | null;
  // ssl + whois
  expiryReminderDays: number | null;
  ignoreTlsErrors: boolean;
  sslExpiresAt: string | null;
  /** Last known domain expiry, mirrored by the worker after each whois check. */
  domainExpiresAt: string | null;
  keyword: string | null;
  invertKeyword: boolean;
  // http-only advanced request options (null = defaults: GET, no body, 2xx);
  // httpHeaders is also used for websocket upgrade-request headers
  httpMethod: string | null;
  httpHeaders: Record<string, string> | null;
  httpBody: string | null;
  httpExpectedStatus: string | null;
  /** Structured response assertions (json_path/header/body_regex/body_size). */
  httpAssertions?: HttpAssertionPayload[] | null;
  // push (heartbeat) only — pushToken is only returned to canWrite roles
  pushToken: string | null;
  lastPushedAt: string | null;
  graceSeconds: number | null;
  cronExpression: string | null;
  cronTimezone: string | null;
  maxRunSeconds: number | null;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastDurationMs: number | null;
  // dns-only
  dnsRecordType: string | null;
  dnsExpectedValue: string | null;
  // grpc-only
  grpcService: string | null;
  grpcTls: boolean;
  // whois-only (null = IANA referral lookup)
  whoisServer: string | null;
  // smtp-only
  smtpStartTls: boolean;
  createdAt: string;
  /** True while an active maintenance window silences this monitor. */
  isInMaintenance?: boolean;
  /** 24h uptime % — only present when requested via ?include=uptime. */
  uptime24h?: number | null;
}

export interface MaintenanceWindow {
  id: string;
  workspaceId: string;
  name: string;
  startsAt: string;
  endsAt: string;
  recurrence: "none" | "weekly";
  monitorIds: string[] | null;
  createdAt: string;
}

/** Workspace-scoped notification destination ("Ops Slack", "On-call e-mail"). */
export interface NotificationChannel {
  id: string;
  workspaceId: string;
  /** Required human label. */
  name: string;
  type:
    | "slack"
    | "telegram"
    | "email"
    | "webhook"
    | "discord"
    | "ntfy"
    | "gotify"
    | "teams"
    | "pagerduty";
  /** slack: incoming-webhook URL (redacted in API responses once saved). */
  slackWebhookUrl: string | null;
  /** telegram: numeric chat id (bot token lives in the server env). */
  telegramChatId: string | null;
  /** email: recipient address (SMTP lives in the server env). */
  emailTo: string | null;
  /** webhook: generic JSON endpoint (optional HMAC secret below). */
  webhookUrl: string | null;
  webhookSecret: string | null;
  /** discord: Discord incoming-webhook URL ({ content }/{ embeds } payload). */
  discordWebhookUrl: string | null;
  /** ntfy: server base URL + topic (+ optional token/priority/tags). */
  ntfyServerUrl: string | null;
  ntfyTopic: string | null;
  ntfyToken: string | null;
  ntfyPriority: number | null;
  ntfyTags: string | null;
  /** gotify: server URL + application token (+ optional priority). */
  gotifyServerUrl: string | null;
  gotifyAppToken: string | null;
  gotifyPriority: number | null;
  /** teams: Microsoft Teams incoming-webhook / Power Automate workflow URL. */
  teamsWebhookUrl: string | null;
  /** pagerduty: Events API v2 routing key. */
  pagerdutyRoutingKey: string | null;
  /** Which incident events this channel receives. */
  notifyOn: "all" | "down_only" | "recovery_only";
  createdAt: string;
  /** How many monitors reference this channel (delete warning in the UI). */
  monitorCount?: number;
}

export type NotificationDeliveryEvent =
  | "incident_opened"
  | "incident_resolved"
  | "incident_reminder"
  | "test";
export type NotificationDeliveryStatus = "success" | "failed";

/** Secret-free snapshot stored for delivery retries (see packages/notifications). */
export interface NotificationDeliveryPayload {
  version: number;
  kind: "incident" | "test";
  event: NotificationDeliveryEvent;
  channelName?: string;
  monitor?: { id: string; name: string; target: string; type: string };
  outcome?: { responseTimeMs: number | null; error: string | null; kind?: "availability" | "performance" };
  link?: string | null;
}

/** One recorded notification delivery (GET /v1/notification-deliveries). */
export interface NotificationDelivery {
  id: string;
  workspaceId: string;
  /** Snapshot id; null for legacy flat-field sends or deleted channels. */
  channelId: string | null;
  channelName: string;
  channelType: NotificationChannel["type"];
  monitorId: string | null;
  incidentId: string | null;
  eventType: NotificationDeliveryEvent;
  status: NotificationDeliveryStatus;
  httpStatus: number | null;
  errorMessage: string | null;
  attemptCount: number;
  durationMs: number;
  payload: NotificationDeliveryPayload;
  retriedFromId: string | null;
  createdAt: string;
}

export interface NotificationDeliveriesPage {
  deliveries: NotificationDelivery[];
  hasMore: boolean;
  limit?: number;
  offset?: number;
}

export interface Check {
  id: string;
  ok: boolean;
  responseTimeMs: number | null;
  /** True when the check succeeded but exceeded the monitor's slow threshold. */
  slow?: boolean;
  message: string | null;
  /** Regional probe name for regional-worker checks; null for legacy/push. */
  region?: string | null;
  checkedAt: string;
}

/** Latest persisted probe state for one region (GET /v1/monitors/:id/regions). */
export interface MonitorRegionStatus {
  region: string;
  status: "up" | "degraded" | "down" | "pending";
  consecutiveFailures: number;
  lastCheckedAt: string | null;
  lastOk: boolean | null;
  lastResponseTimeMs: number | null;
  lastError: string | null;
  /** true when the last check is outside the confirmation window. */
  stale: boolean;
}

export interface MonitorRegionsResponse {
  minFailedRegions: number;
  confirmationWindowSeconds: number;
  regions: MonitorRegionStatus[];
}

export interface Incident {
  id: string;
  /** "performance" = degraded response-time incident; "availability" = down. */
  kind?: "availability" | "performance";
  message: string | null;
  startedAt: string;
  resolvedAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  acknowledgedByName: string | null;
  notes: string | null;
  remindersSent?: number;
  nextReminderAt?: string | null;
  lastRemindedAt?: string | null;
  rootCause: string | null;
  postmortem: string | null;
  /** null = private (dashboard only); timestamp = public on status pages. */
  postmortemPublishedAt: string | null;
  /** Explicit visibility marker derived from postmortemPublishedAt. */
  postmortemVisibility?: "private" | "public";
}

/** One timeline entry of an incident ("investigating", "identified", …). */
export interface IncidentUpdate {
  id: string;
  incidentId: string;
  /** null = system entry (e.g. the auto-resolve tie-in). */
  userId: string | null;
  authorName: string | null;
  status: "investigating" | "identified" | "monitoring" | "resolved";
  message: string;
  createdAt: string;
}

export type IncidentUpdateStatus = "investigating" | "identified" | "monitoring" | "resolved";

/** Workspace-scoped reusable wording for incident timeline updates. */
export interface IncidentTemplate {
  id: string;
  workspaceId: string;
  name: string;
  defaultStatus: IncidentUpdateStatus;
  message: string;
  createdAt: string;
  updatedAt: string;
}

/** Built-in starter suggestion (not stored until added as a template). */
export interface StarterIncidentTemplate {
  name: string;
  defaultStatus: IncidentUpdateStatus;
  message: string;
}

/** Optional per-page public label/description override for one monitor. */
export interface StatusPageMonitorOverride {
  monitorId: string;
  displayName: string | null;
  description: string | null;
}

export interface StatusPage {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  /** Info banner text on the public page; null = hidden. */
  announcement?: string | null;
  /** Whether the public page lists upcoming maintenance windows. */
  showUpcomingMaintenance?: boolean;
  /** Whether maintenance windows are announced automatically (default true). */
  autoAnnounceMaintenance?: boolean;
  /** Visual theme id (classic | minimal | terminal | cards | warm). */
  theme?: string | null;
  /** Appearance override (system | light | dark). */
  themeMode?: string | null;
  createdAt: string;
  monitorIds: string[];
  /** Per-monitor public display overrides (GET /:id, list, PATCH responses). */
  monitorOverrides?: StatusPageMonitorOverride[];
  /** Component groups in display order (GET /:id, list, PATCH responses). */
  groups?: StatusPageGroup[];
}

/** Named section on a status page ("Infrastructure"); members render under it. */
export interface StatusPageGroup {
  id: string;
  statusPageId: string;
  name: string;
  position: number;
  createdAt: string;
}

export interface StatusPageDomain {
  id: string;
  statusPageId: string;
  domain: string;
  status: "pending" | "verified" | "failed";
  verificationToken: string;
  lastError: string | null;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export {
  normalizeWorkspaces,
  type Workspace,
  type WorkspaceMembership,
} from "./workspaces";

export interface WorkspaceMember {
  userId: string;
  email: string;
  name: string | null;
  role: string;
  joinedAt: string;
}

export interface WorkspaceInvite {
  id: string;
  email: string;
  role: string;
  status: string;
  /** UI-facing state: active (pending, not expired) | expired | used. */
  state: "active" | "expired" | "used";
  invitedByEmail: string | null;
  invitedByName: string | null;
  /** Only present while the invite can still be accepted. */
  inviteUrl?: string;
  expiresAt: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  /** Actor's current identity — null once the user row is deleted. */
  actorEmail: string | null;
  actorName: string | null;
}

export interface AuditLogsPage {
  logs: AuditLogEntry[];
  hasMore: boolean;
}

/** In-app notification (bell) event, as returned by GET /v1/notifications. */
export interface UserEvent {
  id: string;
  type: string;
  title: string;
  body: string | null;
  /** Dashboard-relative path, e.g. "/monitors/<id>". */
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface UserEventsPage {
  events: UserEvent[];
  hasMore: boolean;
}

export type UptimeWindow = "24h" | "7d" | "30d";

/** Time ranges for the response-time chart (checks endpoint `window` param). */
export type ChecksWindow = "1h" | "24h" | "7d";

export interface UptimeBucket {
  start: string;
  total: number;
  ok: number;
  uptime: number | null;
}

export interface UptimeWindows {
  h24: number | null;
  d7: number | null;
  d30: number | null;
}

export interface MonitorUptime {
  windows: UptimeWindows;
  buckets: UptimeBucket[];
}

/** Ranges supported by the authenticated monitor analytics endpoint. */
export type AnalyticsRange = "24h" | "7d" | "30d";

export interface ResponseTrendPoint {
  /** Bucket start as ISO (UTC). */
  start: string;
  /** Average response time from hourly rollups (raw checks for the partial bucket). */
  avgMs: number | null;
  /** p95 from retained raw checks; null when raw samples are absent/pruned. */
  p95Ms: number | null;
  p95Samples: number;
  /**
   * Slow-but-successful checks in the bucket from retained raw checks
   * (`checks.slow`); null when raw data is absent/pruned for the bucket.
   */
  slow: number | null;
  total: number;
  ok: number;
  uptime: number | null;
}

export interface ResponseTrendSummary {
  avgMs: number | null;
  p95Ms: number | null;
  p95Samples: number;
  /** False when raw check retention is shorter than the selected range. */
  p95Complete: boolean;
  total: number;
  ok: number;
  uptime: number | null;
}

export interface ResponseTimeAnalytics {
  range: AnalyticsRange;
  granularity: "hour" | "day";
  points: ResponseTrendPoint[];
  summary: ResponseTrendSummary;
}

export interface DailyUptimeBucket {
  /** UTC day start as ISO. */
  date: string;
  total: number;
  ok: number;
  uptime: number | null;
}

export interface UptimeAnalytics {
  days: number;
  daily: DailyUptimeBucket[];
  uptime: number | null;
  daysWithData: number;
}

export interface IncidentAnalytics {
  range: AnalyticsRange;
  count: number;
  ongoing: number;
  resolved: number;
  longestMs: number | null;
  mttrMs: number | null;
  current: { id: string; startedAt: string; durationMs: number } | null;
}

export interface MonitorAnalytics {
  monitorId: string;
  range: AnalyticsRange;
  generatedAt: string;
  rawRetentionDays: number;
  responseTime: ResponseTimeAnalytics;
  uptime: UptimeAnalytics;
  incidents: IncidentAnalytics;
}

/**
 * Server-side API client: attaches the httpOnly session cookie as a bearer
 * token and always revalidates (no fetch caching for live status data).
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getSessionToken();
  const workspaceId = await getWorkspaceId();
  // let the browser set the multipart boundary for FormData bodies
  const isJson = typeof init.body === "string" || init.body === undefined;
  const headers: Record<string, string> = {
    ...(isJson ? { "content-type": "application/json" } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers.authorization = `Bearer ${token}`;
  if (workspaceId) headers["x-workspace-id"] = workspaceId;
  // Forward the browser's client IP to the API behind this server-side proxy
  // so shared rate limits and login lockouts are per real client.
  try {
    const clientIp = resolveForwardedClientIp(await nextHeaders());
    if (clientIp && !headers["x-forwarded-for"]) headers["x-forwarded-for"] = clientIp;
  } catch {
    // headers() unavailable (e.g. build-time render) — skip forwarding
  }
  return fetch(`${API_URL}${path}`, { ...init, headers, cache: "no-store" });
}
