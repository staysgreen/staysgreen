/**
 * Pure alert-policy helpers shared by the monitor form, snooze controls and
 * list/detail indicators. Kept dependency-free so they are unit-testable in
 * Node without rendering React.
 */

export const SNOOZE_MIN_MINUTES = 15;
export const SNOOZE_MAX_MINUTES = 30 * 24 * 60;
export const REMINDER_MIN_MINUTES = 1;
export const REMINDER_MAX_MINUTES = 24 * 60;
export const MAX_REMINDERS_MIN = 1;
export const MAX_REMINDERS_MAX = 10;
export const DEFAULT_MAX_REMINDERS = 3;

/** Preset snooze durations exposed by the snooze dialog (within 15m..30d). */
export const SNOOZE_PRESETS: ReadonlyArray<{ minutes: number; label: string }> = [
  { minutes: 15, label: "15 minutes" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 240, label: "4 hours" },
  { minutes: 480, label: "8 hours" },
  { minutes: 1440, label: "24 hours" },
  { minutes: 4320, label: "3 days" },
  { minutes: 10080, label: "7 days" },
  { minutes: 43200, label: "30 days" },
];

/** Sentinel Select value for "no escalation channel" (Radix forbids ""). */
export const NO_ESCALATION_CHANNEL = "none";

/** Pure: active while snoozedUntil is strictly in the future. */
export function isSnoozeActive(
  snoozedUntil: string | Date | null | undefined,
  now: number | Date = Date.now(),
): boolean {
  if (!snoozedUntil) return false;
  const untilMs = snoozedUntil instanceof Date ? snoozedUntil.getTime() : Date.parse(snoozedUntil);
  const nowMs = now instanceof Date ? now.getTime() : now;
  return Number.isFinite(untilMs) && Number.isFinite(nowMs) && untilMs > nowMs;
}

/** Pure: remaining snooze milliseconds, clamped to >= 0. */
export function remainingSnoozeMs(
  snoozedUntil: string | Date | null | undefined,
  now: number | Date = Date.now(),
): number {
  if (!snoozedUntil) return 0;
  const untilMs = snoozedUntil instanceof Date ? snoozedUntil.getTime() : Date.parse(snoozedUntil);
  const nowMs = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(untilMs) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, untilMs - nowMs);
}

/**
 * Pure: compact countdown ("2d 4h", "4h 15m", "15m 30s", "45s", "0s").
 * Rounds up so an active snooze never reads "0s" before it expires.
 */
export function formatCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s";
  const totalSeconds = Math.ceil(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return seconds > 0 && minutes < 10 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  return `${seconds}s`;
}

/** Pure: normalized POST /snooze payload (clamped duration, trimmed reason/null). */
export function buildSnoozePayload(
  durationMinutes: number,
  reason?: string | null,
): { durationMinutes: number; reason: string | null } {
  const clamped = Number.isFinite(durationMinutes)
    ? Math.min(SNOOZE_MAX_MINUTES, Math.max(SNOOZE_MIN_MINUTES, Math.round(durationMinutes)))
    : SNOOZE_MIN_MINUTES;
  const trimmed = reason?.trim() ?? "";
  return { durationMinutes: clamped, reason: trimmed.length > 0 ? trimmed.slice(0, 500) : null };
}

/** Pure: "15m", "1h", "1h 30m", "2d" style interval label. */
export function formatReminderInterval(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return "off";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

/** Pure: human summary shown on the monitor detail page. */
export function describeReminderPolicy(
  alertReminderMinutes: number | null | undefined,
  maxReminders: number,
  escalationChannelName?: string | null,
): string {
  if (alertReminderMinutes == null) return "Reminders off";
  const base = `Every ${formatReminderInterval(alertReminderMinutes)} · max ${maxReminders}`;
  return escalationChannelName ? `${base} · escalates to ${escalationChannelName}` : base;
}

export interface ReminderPolicyFormValues {
  alertReminderMinutes: string;
  maxReminders: string;
  escalationChannelId: string;
}

export interface ReminderPolicyPayload {
  alertReminderMinutes: number | null;
  maxReminders: number;
  escalationChannelId: string | null;
}

export type ReminderPolicyParseResult =
  | { ok: true; payload: ReminderPolicyPayload }
  | { ok: false; error: string };

/**
 * Pure: validates + normalizes the monitor form's reminder fields. Mirrors
 * the API bounds so invalid input fails fast with a clear toast. Escalation
 * requires an enabled reminder interval (it fires with the first reminder).
 */
export function parseReminderPolicy(input: ReminderPolicyFormValues): ReminderPolicyParseResult {
  const rawMinutes = input.alertReminderMinutes.trim();
  let alertReminderMinutes: number | null = null;
  if (rawMinutes !== "") {
    const parsed = Number(rawMinutes);
    if (
      !Number.isInteger(parsed) ||
      parsed < REMINDER_MIN_MINUTES ||
      parsed > REMINDER_MAX_MINUTES
    ) {
      return {
        ok: false,
        error: `Reminder interval must be a whole number of minutes between ${REMINDER_MIN_MINUTES} and ${REMINDER_MAX_MINUTES} (or leave empty to disable).`,
      };
    }
    alertReminderMinutes = parsed;
  }

  const rawMax = input.maxReminders.trim();
  const maxReminders = rawMax === "" ? DEFAULT_MAX_REMINDERS : Number(rawMax);
  if (
    !Number.isInteger(maxReminders) ||
    maxReminders < MAX_REMINDERS_MIN ||
    maxReminders > MAX_REMINDERS_MAX
  ) {
    return {
      ok: false,
      error: `Max reminders must be a whole number between ${MAX_REMINDERS_MIN} and ${MAX_REMINDERS_MAX}.`,
    };
  }

  const rawChannel = input.escalationChannelId.trim();
  const escalationChannelId =
    rawChannel === "" || rawChannel === NO_ESCALATION_CHANNEL ? null : rawChannel;
  if (escalationChannelId && alertReminderMinutes == null) {
    return {
      ok: false,
      error: "Set a reminder interval to use an escalation channel (it notifies with the first reminder).",
    };
  }

  return { ok: true, payload: { alertReminderMinutes, maxReminders, escalationChannelId } };
}
