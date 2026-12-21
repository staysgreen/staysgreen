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

/**
 * Fields the DNS-check feature is expected to add to monitors. They are read
 * defensively so the export already carries them once the schema gains them —
 * until then they are simply omitted.
 */
interface DnsForwardCompat {
  dnsRecordType?: unknown;
  dnsExpectedValue?: unknown;
}

export interface ExportedMonitor {
  name: string;
  type: Monitor["type"];
  target: string;
  port: number | null;
  intervalSeconds: number;
  timeoutSeconds: number;
  failureThreshold: number;
  /** Response-time degradation threshold in ms; null = disabled. */
  responseTimeThresholdMs: number | null;
  /** Consecutive slow checks required before degraded (1–10). */
  responseTimeThresholdConsecutive: number;
  keyword: string | null;
  invertKeyword: boolean;
  /** http-only advanced request options (null = defaults: GET, no body, 2xx) */
  httpMethod: string | null;
  httpHeaders: Record<string, string> | null;
  httpBody: string | null;
  httpExpectedStatus: string | null;
  /** http-only structured response assertions (null = none) */
  httpAssertions: HttpAssertion[] | null;
  expiryReminderDays: number | null;
  ignoreTlsErrors: boolean;
  /** dns monitors only (forward-compatible; omitted until the field exists) */
  dnsRecordType?: string | null;
  dnsExpectedValue?: string | null;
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
  const extra = m as Monitor & DnsForwardCompat;
  const out: ExportedMonitor = {
    name: m.name,
    type: m.type,
    target: m.target,
    port: m.port,
    intervalSeconds: m.intervalSeconds,
    timeoutSeconds: m.timeoutSeconds,
    failureThreshold: m.failureThreshold,
    responseTimeThresholdMs: m.responseTimeThresholdMs ?? null,
    responseTimeThresholdConsecutive: m.responseTimeThresholdConsecutive ?? 3,
    keyword: m.keyword,
    invertKeyword: m.invertKeyword ?? false,
    httpMethod: m.httpMethod ?? "GET",
    httpHeaders: m.httpHeaders ?? null,
    httpBody: m.httpBody ?? null,
    httpExpectedStatus: m.httpExpectedStatus ?? null,
    httpAssertions: m.httpAssertions ?? null,
    expiryReminderDays: m.expiryReminderDays,
    ignoreTlsErrors: m.ignoreTlsErrors,
    notifyEmail: m.notifyEmail,
    slackWebhookUrl: m.slackWebhookUrl,
    telegramChatId: m.telegramChatId,
    alertReminderMinutes: m.alertReminderMinutes,
    maxReminders: m.maxReminders,
    paused: m.status === "paused",
  };
  // Forward-compatible passthrough for the upcoming dns monitor fields.
  if (extra.dnsRecordType !== undefined) {
    out.dnsRecordType = extra.dnsRecordType as string | null;
  }
  if (extra.dnsExpectedValue !== undefined) {
    out.dnsExpectedValue = extra.dnsExpectedValue as string | null;
  }
  return out;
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
