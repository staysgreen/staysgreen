/**
 * Monitor template library: pure data + prefill mapping for the new-monitor
 * form. Templates only prefill editable form fields and helpful notes; the
 * form stays fully manual and server validation is unchanged.
 */

import { NO_ESCALATION_CHANNEL } from "./alert-policy";

/** Kept in sync with `MonitorType` in `@/lib/api` (pure module avoids API imports). */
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

export type DnsRecordType = "A" | "AAAA" | "CNAME" | "MX" | "TXT" | "NS";

export type HttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "HEAD"
  | "OPTIONS"
  | "DELETE";

export const MONITOR_TEMPLATE_IDS = [
  "website",
  "api-health",
  "tcp-service",
  "ssl-expiry",
  "dns-record",
  "heartbeat",
] as const;

export type MonitorTemplateId = (typeof MONITOR_TEMPLATE_IDS)[number];

export type MonitorTemplateIcon =
  | "globe"
  | "activity"
  | "server"
  | "shield-check"
  | "network"
  | "heartbeat";

/** Every controlled form field, as strings matching the form inputs/selects. */
export interface MonitorFormValues {
  name: string;
  type: MonitorType;
  target: string;
  port: string;
  expiryReminderDays: string;
  ignoreTlsErrors: boolean;
  intervalSeconds: string;
  timeoutSeconds: string;
  failureThreshold: string;
  minFailedRegions: string;
  responseTimeThresholdMs: string;
  responseTimeThresholdConsecutive: string;
  keyword: string;
  invertKeyword: boolean;
  dnsRecordType: DnsRecordType;
  dnsExpectedValue: string;
  httpMethod: HttpMethod;
  httpHeaders: Array<{ name: string; value: string }>;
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
  alertReminderMinutes: string;
  maxReminders: string;
  escalationChannelId: string;
}

/** Baseline values for a blank manual monitor (matches the original form defaults). */
export const BLANK_MONITOR_FORM_VALUES: MonitorFormValues = {
  name: "",
  type: "http",
  target: "",
  port: "",
  expiryReminderDays: "30",
  ignoreTlsErrors: false,
  intervalSeconds: "60",
  timeoutSeconds: "30",
  failureThreshold: "1",
  minFailedRegions: "1",
  responseTimeThresholdMs: "",
  responseTimeThresholdConsecutive: "3",
  keyword: "",
  invertKeyword: false,
  dnsRecordType: "A",
  dnsExpectedValue: "",
  httpMethod: "GET",
  httpHeaders: [],
  httpBody: "",
  httpExpectedStatus: "",
  graceSeconds: "",
  cronExpression: "",
  cronTimezone: "UTC",
  maxRunSeconds: "",
  grpcService: "",
  grpcTls: false,
  whoisServer: "",
  smtpStartTls: false,
  alertReminderMinutes: "",
  maxReminders: "3",
  escalationChannelId: NO_ESCALATION_CHANNEL,
};

/** Interval options offered by the form (seconds values; API accepts 10–86400). */
export const MONITOR_INTERVAL_OPTIONS = [
  { value: "10", label: "10s" },
  { value: "30", label: "30s" },
  { value: "60", label: "1m" },
  { value: "120", label: "2m" },
  { value: "300", label: "5m" },
  { value: "600", label: "10m" },
  { value: "1800", label: "30m" },
  { value: "3600", label: "1h" },
] as const;

/** Timeout options offered by the form (seconds values; API accepts 1–60). */
export const MONITOR_TIMEOUT_OPTIONS = [
  { value: "5", label: "5s" },
  { value: "10", label: "10s" },
  { value: "30", label: "30s" },
  { value: "60", label: "60s" },
] as const;

export interface MonitorTemplate {
  id: MonitorTemplateId;
  name: string;
  /** One-line summary shown on template cards. */
  tagline: string;
  /** Longer explanation shown when the template is selected. */
  description: string;
  icon: MonitorTemplateIcon;
  type: MonitorType;
  /** Partial prefill; `resolveMonitorFormValues` merges it over the blank defaults. */
  defaults: Partial<MonitorFormValues> & Pick<MonitorFormValues, "type">;
  /** Helpful setup notes shown under the selected template summary. */
  notes: string[];
}

export const MONITOR_TEMPLATES: readonly MonitorTemplate[] = [
  {
    id: "website",
    name: "Website uptime",
    tagline: "HTTP(S) homepage check",
    description:
      "Checks that your website responds with a healthy status code. Add a keyword to verify page content.",
    icon: "globe",
    type: "http",
    defaults: {
      type: "http",
      name: "Website",
      intervalSeconds: "60",
      timeoutSeconds: "30",
      failureThreshold: "3",
    },
    notes: [
      "Enter the full URL, e.g. https://example.com — redirects are followed.",
      "Expects a 2xx response by default; add a keyword or expected status in Advanced HTTP options if needed.",
      "A failure threshold of 3 avoids alerts from a single transient blip.",
    ],
  },
  {
    id: "api-health",
    name: "API health endpoint",
    tagline: "Status + JSON keyword check",
    description:
      "Polls a health endpoint and verifies both the HTTP status code and a response-body keyword — ideal for JSON APIs.",
    icon: "activity",
    type: "http",
    defaults: {
      type: "http",
      name: "API health",
      intervalSeconds: "60",
      timeoutSeconds: "10",
      failureThreshold: "3",
      httpMethod: "GET",
      httpExpectedStatus: "200",
      keyword: '"status":"ok"',
    },
    notes: [
      "Enter your health endpoint URL, e.g. https://api.example.com/health.",
      'Expects HTTP 200 and the literal body text "status":"ok" — edit either field to match your API.',
      "Need auth headers or a request body? Open Advanced HTTP options below.",
    ],
  },
  {
    id: "tcp-service",
    name: "TCP service",
    tagline: "Host + port connectivity",
    description:
      "Confirms that a TCP port accepts connections — databases, caches, queues and internal services.",
    icon: "server",
    type: "tcp",
    defaults: {
      type: "tcp",
      name: "TCP service",
      port: "5432",
      intervalSeconds: "60",
      timeoutSeconds: "10",
      failureThreshold: "3",
    },
    notes: [
      "Enter the hostname or IP address of the service.",
      "Port 5432 is prefilled for PostgreSQL — use 6379 for Redis, 3306 for MySQL or 22 for SSH.",
      "Alerts after 3 consecutive failed connection attempts.",
    ],
  },
  {
    id: "ssl-expiry",
    name: "SSL certificate",
    tagline: "Certificate expiry watch",
    description:
      "Tracks the TLS certificate on a hostname and warns before it expires.",
    icon: "shield-check",
    type: "ssl",
    defaults: {
      type: "ssl",
      name: "SSL certificate",
      expiryReminderDays: "30",
      intervalSeconds: "3600",
      timeoutSeconds: "30",
      failureThreshold: "2",
      ignoreTlsErrors: false,
    },
    notes: [
      "Enter the hostname only (e.g. example.com); port 443 is used by default.",
      "Checks hourly and warns when the certificate expires within 30 days.",
      "Enable “Ignore TLS errors” for internal or self-signed certificates.",
    ],
  },
  {
    id: "dns-record",
    name: "DNS record",
    tagline: "Resolve and assert a record",
    description:
      "Resolves a DNS record on a schedule and optionally asserts its expected value.",
    icon: "network",
    type: "dns",
    defaults: {
      type: "dns",
      name: "DNS record",
      dnsRecordType: "A",
      intervalSeconds: "300",
      timeoutSeconds: "10",
      failureThreshold: "2",
    },
    notes: [
      "Enter the hostname to resolve (e.g. example.com).",
      "Checks an A record every 5 minutes — switch to AAAA, CNAME, MX, TXT or NS as needed.",
      "Optionally set an expected value; empty means any healthy answer counts as up.",
    ],
  },
  {
    id: "heartbeat",
    name: "Heartbeat / cron",
    tagline: "Push monitor for scheduled jobs",
    description:
      "A dead-man's switch for cron jobs and background workers: ping the generated URL after each run and alert when pings stop.",
    icon: "heartbeat",
    type: "push",
    defaults: {
      type: "push",
      name: "Heartbeat",
      intervalSeconds: "3600",
      timeoutSeconds: "30",
      failureThreshold: "1",
      graceSeconds: "300",
    },
    notes: [
      "Save the monitor to get a private push URL, then call it after every successful run.",
      "Expected hourly; 5 minutes of extra grace is allowed before the monitor is marked late.",
      "Grace seconds are added on top of the interval — no target URL or port is needed.",
    ],
  },
] as const;

const TEMPLATES_BY_ID = new Map<MonitorTemplateId, MonitorTemplate>(
  MONITOR_TEMPLATES.map((template) => [template.id, template]),
);

/** Resolve a raw query-string value to a known template id (null if invalid). */
export function parseTemplateId(value: unknown): MonitorTemplateId | null {
  if (typeof value !== "string") return null;
  return (MONITOR_TEMPLATE_IDS as readonly string[]).includes(value)
    ? (value as MonitorTemplateId)
    : null;
}

export function getMonitorTemplate(id: string | null | undefined): MonitorTemplate | null {
  const parsed = parseTemplateId(id);
  return parsed ? (TEMPLATES_BY_ID.get(parsed) ?? null) : null;
}

function cloneFormValues(values: MonitorFormValues): MonitorFormValues {
  return {
    ...values,
    httpHeaders: values.httpHeaders.map((header) => ({ ...header })),
  };
}

/**
 * Merge a template's partial defaults over the blank form baseline. Always
 * returns a fresh object (including fresh header rows) so form state never
 * mutates the shared template data. Unknown/null ids yield the blank form.
 */
export function resolveMonitorFormValues(
  templateId: MonitorTemplateId | null | undefined,
): MonitorFormValues {
  const base = cloneFormValues(BLANK_MONITOR_FORM_VALUES);
  const template = templateId ? getMonitorTemplate(templateId) : null;
  if (!template) return base;
  return {
    ...base,
    ...template.defaults,
    httpHeaders: (template.defaults.httpHeaders ?? base.httpHeaders).map((header) => ({
      ...header,
    })),
  };
}

/** Whether selecting this template should expand the advanced HTTP section. */
export function needsAdvancedHttp(values: MonitorFormValues): boolean {
  if (values.type !== "http") return false;
  return (
    values.httpMethod !== "GET" ||
    values.httpHeaders.length > 0 ||
    values.httpBody !== "" ||
    values.httpExpectedStatus !== ""
  );
}
