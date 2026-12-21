import type { Monitor, MonitorType } from "./api";
import { normalizeMinFailedRegions } from "./regions";

export const MONITOR_TYPE_LABELS: Record<MonitorType, string> = {
  http: "HTTP(S)",
  tcp: "TCP",
  ping: "Ping (ICMP)",
  ssl: "SSL certificate",
  dns: "DNS record",
  push: "Heartbeat (push)",
  grpc: "gRPC health",
  websocket: "WebSocket",
  whois: "WHOIS expiry",
  smtp: "SMTP handshake",
};

export const MONITOR_TYPE_OPTIONS: Array<{ value: MonitorType; label: string }> = [
  { value: "http", label: "HTTP(S)" },
  { value: "tcp", label: "TCP" },
  { value: "ping", label: "Ping (ICMP)" },
  { value: "ssl", label: "SSL Certificate" },
  { value: "dns", label: "DNS Record" },
  { value: "push", label: "Heartbeat (push)" },
  { value: "grpc", label: "gRPC Health" },
  { value: "websocket", label: "WebSocket" },
  { value: "whois", label: "WHOIS / Domain Expiry" },
  { value: "smtp", label: "SMTP Handshake" },
];

export function monitorTypeLabel(type: MonitorType | string): string {
  return MONITOR_TYPE_LABELS[type as MonitorType] ?? type;
}

/** Display-friendly target (host:port for port-based checks, DNS record hint). */
export function monitorTargetLabel(
  m: Pick<Monitor, "type" | "target" | "port" | "dnsRecordType">,
): string {
  if (m.type === "tcp" || m.type === "grpc") {
    return `${m.target}:${m.port ?? "?"}`;
  }
  if (m.type === "smtp") {
    return `${m.target}:${m.port ?? 25}`;
  }
  if (m.type === "dns" && m.dnsRecordType) {
    return `${m.target} (${m.dnsRecordType})`;
  }
  return m.target;
}

export interface HeaderRow {
  name: string;
  value: string;
}

export interface MonitorFormState {
  type: MonitorType;
  name: string;
  target: string;
  port: string;
  intervalSeconds: string;
  timeoutSeconds: string;
  failureThreshold: string;
  /** Regional consensus: distinct failing regions required (string form input). */
  minFailedRegions: string;
  expiryReminderDays: string;
  ignoreTlsErrors: boolean;
  keyword: string;
  invertKeyword: boolean;
  dnsRecordType: string;
  dnsExpectedValue: string;
  httpMethod: string;
  httpHeaders: HeaderRow[];
  httpBody: string;
  httpExpectedStatus: string;
  graceSeconds: string;
  cronExpression: string;
  cronTimezone: string;
  maxRunSeconds: string;
  grpcService: string;
  grpcTls: boolean;
  whoisServer: string;
  smtpStartTls: boolean;
  channelIds: string[];
  /** Legacy per-monitor notification fields (only sent when rendered/editing). */
  legacyEmail: boolean;
  legacySlack: boolean;
  legacyTelegram: boolean;
  notifyEmail: string;
  slackWebhookUrl: string;
  telegramChatId: string;
}

function nonEmpty(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function headerObject(rows: HeaderRow[]): Record<string, string> | null {
  const useful = rows
    .map((r) => ({ name: r.name.trim(), value: r.value }))
    .filter((r) => r.name.length > 0);
  if (useful.length === 0) return null;
  return Object.fromEntries(useful.map((r) => [r.name, r.value]));
}

/**
 * Builds the POST/PATCH /v1/monitors payload from the form state. Type-specific
 * fields are only sent for their own monitor type so PATCH never trips the
 * API's cross-type guards and switching/non-matching fields stay null.
 */
export function buildMonitorPayload(
  state: MonitorFormState,
  opts: { editing: boolean },
): Record<string, unknown> {
  const { type } = state;
  const payload: Record<string, unknown> = {
    name: state.name,
    intervalSeconds: Number(state.intervalSeconds),
    timeoutSeconds: Number(state.timeoutSeconds),
    failureThreshold: Math.min(10, Math.max(1, Number(state.failureThreshold) || 1)),
    minFailedRegions:
      type === "push" ? 1 : normalizeMinFailedRegions(state.minFailedRegions),
    notificationChannelIds: state.channelIds,
  };
  if (!opts.editing) payload.type = type;
  // push monitors have no target (the job reports in itself)
  if (type !== "push") payload.target = state.target;

  if (type === "tcp" || type === "grpc") {
    payload.port = state.port.trim() ? Number(state.port) : null;
  } else if (type === "smtp") {
    payload.port = state.port.trim() ? Number(state.port) : null;
  }

  if (type === "ssl" || type === "whois") {
    payload.expiryReminderDays = state.expiryReminderDays.trim()
      ? Number(state.expiryReminderDays)
      : null;
  }
  if (type === "ssl" || type === "websocket" || type === "grpc" || type === "smtp") {
    payload.ignoreTlsErrors = state.ignoreTlsErrors;
  }

  if (type === "http") {
    payload.keyword = nonEmpty(state.keyword);
    payload.invertKeyword = state.invertKeyword;
    payload.httpMethod = state.httpMethod;
    payload.httpHeaders = headerObject(state.httpHeaders);
    payload.httpBody = state.httpBody.length > 0 ? state.httpBody : null;
    payload.httpExpectedStatus = nonEmpty(state.httpExpectedStatus);
  } else if (type === "websocket") {
    payload.httpHeaders = headerObject(state.httpHeaders);
  }

  if (type === "dns") {
    payload.dnsRecordType = state.dnsRecordType;
    payload.dnsExpectedValue = nonEmpty(state.dnsExpectedValue);
  }
  if (type === "push") {
    payload.graceSeconds = state.graceSeconds.trim() ? Number(state.graceSeconds) : null;
    payload.cronExpression = nonEmpty(state.cronExpression);
    payload.cronTimezone = nonEmpty(state.cronExpression)
      ? (nonEmpty(state.cronTimezone) ?? "UTC")
      : null;
    payload.maxRunSeconds = state.maxRunSeconds.trim()
      ? Number(state.maxRunSeconds)
      : null;
  }
  if (type === "grpc") {
    payload.grpcService = nonEmpty(state.grpcService);
    payload.grpcTls = state.grpcTls;
  }
  if (type === "whois") {
    payload.whoisServer = nonEmpty(state.whoisServer);
  }
  if (type === "smtp") {
    payload.smtpStartTls = state.smtpStartTls;
  }

  // Legacy per-monitor fields: only sent when their input is rendered for an
  // existing monitor (so nothing is silently cleared on other monitors).
  if (opts.editing) {
    if (state.legacyEmail) payload.notifyEmail = nonEmpty(state.notifyEmail);
    if (state.legacySlack) payload.slackWebhookUrl = nonEmpty(state.slackWebhookUrl);
    if (state.legacyTelegram) payload.telegramChatId = nonEmpty(state.telegramChatId);
  }
  return payload;
}
