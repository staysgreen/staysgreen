import type {
  NotificationChannel,
  NotificationDelivery,
  NotificationDeliveryEvent,
  NotificationDeliveryStatus,
} from "./api";

export interface DeliveryFilters {
  channelId?: string;
  monitorId?: string;
  incidentId?: string;
  status?: NotificationDeliveryStatus;
  event?: NotificationDeliveryEvent;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Deterministic UTC timestamp (SSR and client markup always agree). */
export function formatDeliveryTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

const EVENT_LABELS: Record<NotificationDeliveryEvent, string> = {
  incident_opened: "Incident opened",
  incident_resolved: "Incident resolved",
  incident_reminder: "Incident reminder",
  test: "Test send",
};

export function deliveryEventLabel(event: NotificationDeliveryEvent | string): string {
  return EVENT_LABELS[event as NotificationDeliveryEvent] ?? event;
}

const STATUS_LABELS: Record<NotificationDeliveryStatus, string> = {
  success: "Success",
  failed: "Failed",
};

export function deliveryStatusLabel(status: NotificationDeliveryStatus | string): string {
  return STATUS_LABELS[status as NotificationDeliveryStatus] ?? status;
}

const CHANNEL_TYPE_LABELS: Record<NotificationChannel["type"], string> = {
  slack: "Slack",
  telegram: "Telegram",
  email: "E-mail",
  webhook: "Webhook",
  discord: "Discord",
  ntfy: "ntfy",
  gotify: "Gotify",
  teams: "Microsoft Teams",
  pagerduty: "PagerDuty",
};

export function channelTypeLabel(type: NotificationChannel["type"]): string {
  return CHANNEL_TYPE_LABELS[type] ?? type;
}

export function formatAttempts(count: number): string {
  return `${count} attempt${count === 1 ? "" : "s"}`;
}

export function hasActiveDeliveryFilters(filters: DeliveryFilters): boolean {
  return Boolean(
    filters.channelId ||
      filters.monitorId ||
      filters.incidentId ||
      filters.status ||
      filters.event,
  );
}

/** Builds the query string used by both the dashboard proxy and API fetches. */
export function buildDeliveryQuery(
  filters: DeliveryFilters,
  limit: number,
  offset: number,
): string {
  const params = new URLSearchParams();
  if (filters.channelId) params.set("channelId", filters.channelId);
  if (filters.monitorId) params.set("monitorId", filters.monitorId);
  if (filters.incidentId) params.set("incidentId", filters.incidentId);
  if (filters.status) params.set("status", filters.status);
  if (filters.event) params.set("event", filters.event);
  params.set("limit", String(limit));
  params.set("offset", String(Math.max(0, offset)));
  return params.toString();
}

/** Parses/validates URL search params into delivery filters (invalid → dropped). */
export function parseDeliverySearchParams(
  sp: Record<string, string | string[] | undefined>,
): DeliveryFilters {
  const read = (key: string): string | undefined => {
    const value = sp[key];
    if (Array.isArray(value)) return value[0];
    return value;
  };
  const channelId = read("channelId");
  const monitorId = read("monitorId");
  const incidentId = read("incidentId");
  const status = read("status");
  const event = read("event");
  return {
    ...(isUuid(channelId) ? { channelId } : {}),
    ...(isUuid(monitorId) ? { monitorId } : {}),
    ...(isUuid(incidentId) ? { incidentId } : {}),
    ...(status === "success" || status === "failed" ? { status } : {}),
    ...(event === "incident_opened" ||
    event === "incident_resolved" ||
    event === "incident_reminder" ||
    event === "test"
      ? { event }
      : {}),
  };
}

/** Human error text for a failed retry POST (maps server error codes). */
export function retryErrorMessage(code: string | undefined, httpStatus: number): string {
  switch (code) {
    case "channel_deleted":
      return "The original channel was deleted. Create a new channel and update your monitor's notifications.";
    case "retry_rate_limited":
      return "This delivery was retried recently — try again in a few seconds.";
    case "forbidden":
      return "You need write access to retry notifications.";
    case "invalid_payload":
      return "This delivery's stored payload is invalid and cannot be retried.";
    case "not_found":
      return "This delivery no longer exists.";
    default:
      return `Retry failed (${httpStatus}).`;
  }
}

/** Description of the attempt for the compact meta line. */
export function deliveryAttemptSummary(delivery: NotificationDelivery): string {
  const parts: string[] = [
    formatAttempts(delivery.attemptCount),
    `${delivery.durationMs} ms`,
  ];
  if (delivery.httpStatus !== null) parts.push(`HTTP ${delivery.httpStatus}`);
  return parts.join(" · ");
}
