/**
 * Monitor export/import payload (format v1).
 *
 * The payload is intentionally free of identifiers, workspace references,
 * secrets resolution status and runtime state (no ids, no userId, no
 * consecutiveFailures, no sslExpiresAt): it must round-trip between
 * workspaces, self-host instances and the SaaS layer. Re-imported monitors
 * always start fresh.
 */
import type { HttpAssertion, Monitor } from "@staysgreen/db";

export const EXPORT_FORMAT_VERSION = 1;

export interface ExportedMonitor {
  name: string;
  type: Monitor["type"];
  target: string;
  port: number | null;
  intervalSeconds: number;
  timeoutSeconds: number;
  failureThreshold: number;
  /** Distinct failed regions required before down (default 1; push stays 1). */
  minFailedRegions: number;
  /** Response-time degradation threshold in ms; null = disabled. */
  responseTimeThresholdMs: number | null;
  /** Consecutive slow checks required before degraded (1–10). */
  responseTimeThresholdConsecutive: number;
  keyword: string | null;
  invertKeyword: boolean;
  /**
   * Request headers: http request headers and websocket upgrade-request
   * headers (null = none).
   */
  httpHeaders: Record<string, string> | null;
  /** http-only advanced request options (null = defaults: GET, no body, 2xx) */
  httpMethod: string | null;
  httpBody: string | null;
  httpExpectedStatus: string | null;
  /** http-only structured response assertions (null = none) */
  httpAssertions: HttpAssertion[] | null;
  expiryReminderDays: number | null;
  ignoreTlsErrors: boolean;
  /** push monitors: heartbeat schedule + run lifecycle options */
  graceSeconds: number | null;
  cronExpression: string | null;
  cronTimezone: string | null;
  maxRunSeconds: number | null;
  /** dns monitors only */
  dnsRecordType: string | null;
  dnsExpectedValue: string | null;
  /** grpc monitors only */
  grpcService: string | null;
  grpcTls: boolean;
  /** whois monitors only (null = resolve via IANA referral) */
  whoisServer: string | null;
  /** smtp monitors only */
  smtpStartTls: boolean;
  notifyEmail: string | null;
  slackWebhookUrl: string | null;
  telegramChatId: string | null;
  /** Alert reminder interval in minutes (null = off) and max reminders. */
  alertReminderMinutes: number | null;
  maxReminders: number;
  /**
   * escalationChannelId is intentionally NOT exported: it is a workspace-
   * scoped notification_channel FK (export format is identifier-free and
   * portable across workspaces/instances). Import accepts it when present.
   */
  /** true when the monitor was paused at export time (stays paused on import) */
  paused: boolean;
}

export interface MonitorExportPayload {
  version: number;
  exportedAt: string;
  monitors: ExportedMonitor[];
}

/** Map a monitor row to its portable export representation. */
export function toExportedMonitor(m: Monitor): ExportedMonitor {
  return {
    name: m.name,
    type: m.type,
    target: m.target,
    port: m.port,
    intervalSeconds: m.intervalSeconds,
    timeoutSeconds: m.timeoutSeconds,
    failureThreshold: m.failureThreshold,
    minFailedRegions: m.minFailedRegions ?? 1,
    responseTimeThresholdMs: m.responseTimeThresholdMs ?? null,
    responseTimeThresholdConsecutive: m.responseTimeThresholdConsecutive ?? 3,
    keyword: m.keyword,
    invertKeyword: m.invertKeyword ?? false,
    // http-only fields stay null for other types so exported files round-trip
    // through createMonitorSchema (which rejects http fields on non-http rows).
    httpMethod: m.type === "http" ? (m.httpMethod ?? "GET") : null,
    httpHeaders: m.httpHeaders ?? null,
    httpBody: m.httpBody ?? null,
    httpExpectedStatus: m.httpExpectedStatus ?? null,
    httpAssertions: m.httpAssertions ?? null,
    expiryReminderDays: m.expiryReminderDays,
    ignoreTlsErrors: m.ignoreTlsErrors,
    graceSeconds: m.graceSeconds ?? null,
    cronExpression: m.cronExpression ?? null,
    cronTimezone: m.cronTimezone ?? null,
    maxRunSeconds: m.maxRunSeconds ?? null,
    dnsRecordType: m.dnsRecordType ?? null,
    dnsExpectedValue: m.dnsExpectedValue ?? null,
    grpcService: m.grpcService ?? null,
    grpcTls: m.grpcTls ?? false,
    whoisServer: m.whoisServer ?? null,
    smtpStartTls: m.smtpStartTls ?? false,
    notifyEmail: m.notifyEmail,
    slackWebhookUrl: m.slackWebhookUrl,
    telegramChatId: m.telegramChatId,
    alertReminderMinutes: m.alertReminderMinutes,
    maxReminders: m.maxReminders,
    paused: m.status === "paused",
  };
}

/** Build the full export document for a workspace's monitors. */
export function buildExportPayload(monitors: Monitor[]): MonitorExportPayload {
  return {
    version: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    monitors: monitors.map(toExportedMonitor),
  };
}

/** Turn a zod error into a compact single-line message for import failures. */
export function summarizeIssues(error: { issues: Array<{ path: Array<string | number | symbol>; message: string }> }): string {
  return error.issues
    .map((i) => `${i.path.length ? i.path.join(".") : "entry"}: ${i.message}`)
    .join("; ");
}
