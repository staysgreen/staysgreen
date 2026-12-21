/**
 * Notification delivery visibility primitives shared by the worker and API:
 * normalized payload snapshots (retryable + secret-free), a thin recorder
 * abstraction with sink injection for tests, and bounded/timeout-safe
 * recording that never breaks real notifications.
 */
import type { IncidentEvent, MonitorInfo, NotifyOutcome, ReminderInfo } from "./notify";
import {
  MAX_DELIVERY_ERROR_LENGTH,
  MAX_DELIVERY_TARGET_LENGTH,
  sanitizeDeliveryError,
  sanitizeDeliveryText,
  truncateDeliveryText,
} from "./sanitize";

export const NOTIFICATION_DELIVERY_EVENTS = [
  "incident_opened",
  "incident_resolved",
  "incident_reminder",
  "test",
] as const;
export type NotificationDeliveryEvent = (typeof NOTIFICATION_DELIVERY_EVENTS)[number];

export const NOTIFICATION_DELIVERY_STATUSES = ["success", "failed"] as const;
export type NotificationDeliveryStatus = (typeof NOTIFICATION_DELIVERY_STATUSES)[number];

export type NotificationChannelKind =
  | "slack"
  | "telegram"
  | "email"
  | "webhook"
  | "discord"
  | "ntfy"
  | "gotify"
  | "teams"
  | "pagerduty";

/** Sanitized, retryable snapshot persisted on every delivery row. */
export type NotificationDeliveryPayload = {
  version: 1;
  kind: "incident" | "test";
  event: NotificationDeliveryEvent;
  /** Used by test-send retries to rebuild the original test message. */
  channelName?: string;
  /** Monitor snapshot (incident events only). */
  monitor?: {
    id: string;
    name: string;
    target: string;
    type: string;
  };
  /** Check outcome snapshot (incident events only). */
  outcome?: {
    responseTimeMs: number | null;
    error: string | null;
    /** Preserves degraded/performance incident wording on manual retries. */
    kind?: "availability" | "performance";
  };
  /** Dashboard link included in the message, if any. */
  link?: string | null;
  /** Reminder metadata for incident_reminder deliveries/retries. */
  reminder?: {
    number: number;
    max: number;
    intervalMinutes: number;
    escalated: boolean;
  };
};

export interface NotificationDeliveryRecordInput {
  workspaceId: string;
  /** Snapshot id: nullable for legacy flat-field deliveries. */
  channelId: string | null;
  channelName: string;
  channelType: NotificationChannelKind;
  monitorId: string | null;
  incidentId: string | null;
  eventType: NotificationDeliveryEvent;
  status: NotificationDeliveryStatus;
  httpStatus: number | null;
  errorMessage: string | null;
  attemptCount: number;
  durationMs: number;
  payload: NotificationDeliveryPayload;
  /** Set when this row was created by POST /v1/notification-deliveries/:id/retry. */
  retriedFromId?: string | null;
}

/** Thin recorder interface — worker and API inject a DB-backed sink, tests a fake. */
export interface DeliveryRecorder {
  record(input: NotificationDeliveryRecordInput): Promise<void>;
}

/** Default upper bound for a recording write; recording must never stall checks. */
export const DEFAULT_DELIVERY_RECORD_TIMEOUT_MS = 2000;

export interface DeliveryRecorderOptions {
  /** Maximum time to wait for the sink before giving up (default 2s). */
  timeoutMs?: number;
  /** Called when the sink throws/rejects or times out; must never throw. */
  onError?: (error: unknown, entry: NotificationDeliveryRecordInput) => void;
}

function sanitizeMonitorSnapshot(monitor: MonitorInfo): NonNullable<NotificationDeliveryPayload["monitor"]> {
  return {
    id: truncateDeliveryText(String(monitor.id ?? ""), 100),
    name: sanitizeDeliveryText(monitor.name, 200) ?? "",
    target: sanitizeDeliveryText(monitor.target, MAX_DELIVERY_TARGET_LENGTH) ?? "",
    type: truncateDeliveryText(String(monitor.type ?? "unknown"), 32),
  };
}

function sanitizeOutcomeSnapshot(outcome: NotifyOutcome): NonNullable<NotificationDeliveryPayload["outcome"]> {
  const responseTimeMs =
    typeof outcome.responseTimeMs === "number" && Number.isFinite(outcome.responseTimeMs)
      ? Math.max(0, Math.round(outcome.responseTimeMs))
      : null;
  const snapshot: NonNullable<NotificationDeliveryPayload["outcome"]> = {
    responseTimeMs,
    error: sanitizeDeliveryError(outcome.error, MAX_DELIVERY_ERROR_LENGTH),
  };
  if (outcome.kind === "availability" || outcome.kind === "performance") {
    snapshot.kind = outcome.kind;
  }
  return snapshot;
}

function sanitizeReminderSnapshot(
  reminder: ReminderInfo,
): NonNullable<NotificationDeliveryPayload["reminder"]> {
  const int = (value: number, min: number, max: number, fallback: number) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value)))
      : fallback;
  return {
    number: int(reminder.number, 1, 10_000, 1),
    max: int(reminder.max, 1, 10_000, 1),
    intervalMinutes: int(reminder.intervalMinutes, 0, 100_000, 0),
    escalated: reminder.escalated === true,
  };
}

/** Builds a secret-free, retryable payload snapshot for an incident notification. */
export function buildIncidentDeliveryPayload(input: {
  event:
    | IncidentEvent
    | "incident_opened"
    | "incident_resolved"
    | "incident_reminder";
  monitor: MonitorInfo;
  outcome: NotifyOutcome;
  link?: string | null;
  reminder?: ReminderInfo | null;
}): NotificationDeliveryPayload {
  const event: NotificationDeliveryEvent =
    input.event === "opened" || input.event === "incident_opened"
      ? "incident_opened"
      : input.event === "reminder" || input.event === "incident_reminder"
        ? "incident_reminder"
        : "incident_resolved";
  const payload: NotificationDeliveryPayload = {
    version: 1,
    kind: "incident",
    event,
    monitor: sanitizeMonitorSnapshot(input.monitor),
    outcome: sanitizeOutcomeSnapshot(input.outcome),
    link: input.link ? sanitizeDeliveryText(input.link, 1000) : null,
  };
  if (input.reminder) {
    payload.reminder = sanitizeReminderSnapshot(input.reminder);
  }
  return payload;
}

/** Builds a secret-free, retryable payload snapshot for a channel test-send. */
export function buildTestDeliveryPayload(channelName: string): NotificationDeliveryPayload {
  return {
    version: 1,
    kind: "test",
    event: "test",
    channelName: sanitizeDeliveryText(channelName, 200) ?? "",
  };
}

/**
 * Re-sanitizes a payload snapshot field by field (no spreading of unknown
 * keys, so accidental secret fields can never be persisted).
 */
export function sanitizeDeliveryPayload(payload: NotificationDeliveryPayload): NotificationDeliveryPayload {
  const base: NotificationDeliveryPayload = {
    version: 1,
    kind: payload.kind === "test" ? "test" : "incident",
    event: payload.event,
  };
  if (payload.channelName !== undefined) {
    base.channelName = sanitizeDeliveryText(payload.channelName, 200) ?? "";
  }
  if (payload.kind !== "test" && payload.monitor) {
    base.monitor = sanitizeMonitorSnapshot(payload.monitor);
  }
  if (payload.kind !== "test" && payload.outcome) {
    base.outcome = sanitizeOutcomeSnapshot(payload.outcome);
  }
  if (payload.link !== undefined) {
    base.link = payload.link === null ? null : sanitizeDeliveryText(payload.link, 1000);
  }
  if (payload.kind !== "test" && payload.reminder) {
    base.reminder = sanitizeReminderSnapshot(payload.reminder);
  }
  return base;
}

/** Normalizes and sanitizes a delivery record before it reaches any sink. */
export function sanitizeDeliveryRecord(
  input: NotificationDeliveryRecordInput,
): NotificationDeliveryRecordInput {
  const httpStatus =
    typeof input.httpStatus === "number" &&
    Number.isInteger(input.httpStatus) &&
    input.httpStatus >= 100 &&
    input.httpStatus <= 599
      ? input.httpStatus
      : null;
  const attemptCount =
    typeof input.attemptCount === "number" && Number.isFinite(input.attemptCount)
      ? Math.max(0, Math.round(input.attemptCount))
      : 0;
  const durationMs =
    typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
      ? Math.max(0, Math.round(input.durationMs))
      : 0;
  return {
    workspaceId: input.workspaceId,
    channelId: input.channelId ?? null,
    channelName: sanitizeDeliveryText(input.channelName, 200) ?? "unknown channel",
    channelType: input.channelType,
    monitorId: input.monitorId ?? null,
    incidentId: input.incidentId ?? null,
    eventType: input.eventType,
    status: input.status === "success" ? "success" : "failed",
    httpStatus,
    errorMessage:
      input.status === "success"
        ? null
        : sanitizeDeliveryError(input.errorMessage, MAX_DELIVERY_ERROR_LENGTH),
    attemptCount,
    durationMs,
    payload: sanitizeDeliveryPayload(input.payload),
    retriedFromId: input.retriedFromId ?? null,
  };
}

/**
 * Wraps a sink (DB insert) into a recorder that:
 * - sanitizes every record before writing;
 * - catches sync/async failures and timeouts (bounded by `timeoutMs`);
 * - never throws, so notifications/check loops are unaffected by recording.
 */
export function createDeliveryRecorder(
  sink: (entry: NotificationDeliveryRecordInput) => Promise<unknown> | unknown,
  options: DeliveryRecorderOptions = {},
): DeliveryRecorder {
  const timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_DELIVERY_RECORD_TIMEOUT_MS);
  return {
    async record(input) {
      const entry = sanitizeDeliveryRecord(input);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.resolve().then(() => sink(entry)),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error("notification delivery recording timed out")),
              timeoutMs,
            );
            if (typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
              timer.unref();
            }
          }),
        ]);
      } catch (err) {
        try {
          options.onError?.(err, entry);
        } catch {
          // diagnostics must never surface into the notification path
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}
