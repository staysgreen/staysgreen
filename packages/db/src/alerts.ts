/**
 * Pure alert-policy primitives shared by the API validation layer, the
 * worker and (via re-exported constants) the dashboard.
 *
 * Snooze: a monitor can be silenced for 15 minutes up to 30 days. While an
 * active snooze exists (`snoozedUntil > now`) checks, status transitions and
 * incidents keep running as usual — only notifications are suppressed.
 * Expired snoozes resume automatically because everything keys off the
 * timestamp comparison instead of a background "wake up" job.
 *
 * Reminders: when an incident opens on a monitor with `alertReminderMinutes`
 * set, the first reminder is scheduled one interval later (capped by
 * `maxReminders`). Each claim advances the schedule; the escalation channel
 * (when configured) is notified with the first reminder.
 */

/** Minimum snooze duration: 15 minutes. */
export const SNOOZE_MIN_MINUTES = 15;
/** Maximum snooze duration: 30 days. */
export const SNOOZE_MAX_MINUTES = 30 * 24 * 60;

/** Reminder interval bounds in minutes (1 minute .. 24 hours). */
export const ALERT_REMINDER_MIN_MINUTES = 1;
export const ALERT_REMINDER_MAX_MINUTES = 24 * 60;

/** Maximum reminders per incident bounds + default. */
export const MAX_REMINDERS_MIN = 1;
export const MAX_REMINDERS_MAX = 10;
export const DEFAULT_MAX_REMINDERS = 3;

const MINUTE_MS = 60_000;

/** Pure: clamps a snooze duration into the supported [15m, 30d] range. */
export function clampSnoozeMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return SNOOZE_MIN_MINUTES;
  return Math.min(SNOOZE_MAX_MINUTES, Math.max(SNOOZE_MIN_MINUTES, Math.round(minutes)));
}

/** Pure: timestamp a snooze of `durationMinutes` starting at `now` ends. */
export function snoozedUntilFrom(durationMinutes: number, now: Date = new Date()): Date {
  return new Date(now.getTime() + clampSnoozeMinutes(durationMinutes) * MINUTE_MS);
}

/** Pure: true while a snooze is active (expired/null snoozes resume automatically). */
export function isSnoozeActive(
  snoozedUntil: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (snoozedUntil == null) return false;
  const until = snoozedUntil instanceof Date ? snoozedUntil : new Date(snoozedUntil);
  if (Number.isNaN(until.getTime())) return false;
  return until.getTime() > now.getTime();
}

/** Pure: milliseconds until an active snooze expires (0 when not snoozed). */
export function remainingSnoozeMs(
  snoozedUntil: Date | string | null | undefined,
  now: Date = new Date(),
): number {
  if (!isSnoozeActive(snoozedUntil, now)) return 0;
  const until = snoozedUntil instanceof Date ? snoozedUntil : new Date(snoozedUntil!);
  return Math.max(0, until.getTime() - now.getTime());
}

/**
 * Pure: first reminder timestamp for an incident opened at `now`, or null
 * when reminders are disabled (alertReminderMinutes null) or maxReminders is
 * not positive.
 */
export function firstReminderAt(
  now: Date,
  alertReminderMinutes: number | null | undefined,
  maxReminders: number = DEFAULT_MAX_REMINDERS,
): Date | null {
  if (alertReminderMinutes == null || !Number.isFinite(alertReminderMinutes)) return null;
  if (alertReminderMinutes <= 0 || !Number.isFinite(maxReminders) || maxReminders <= 0) return null;
  return new Date(now.getTime() + alertReminderMinutes * MINUTE_MS);
}

/**
 * Pure: next reminder timestamp after reminder number `reminderNumber`
 * (1-based) was sent at `now`. Returns null once maxReminders is reached or
 * reminders are disabled.
 */
export function nextReminderAtAfterSend(
  now: Date,
  reminderNumber: number,
  maxReminders: number,
  intervalMinutes: number | null | undefined,
): Date | null {
  if (intervalMinutes == null || !Number.isFinite(intervalMinutes) || intervalMinutes <= 0) return null;
  if (!Number.isFinite(maxReminders) || reminderNumber >= maxReminders) return null;
  return new Date(now.getTime() + intervalMinutes * MINUTE_MS);
}

/** Pure: escalation channel is notified WITH the first reminder only. */
export function shouldEscalateReminder(reminderNumber: number): boolean {
  return reminderNumber === 1;
}
