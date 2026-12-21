import { describe, expect, it } from "vitest";
import {
  ALERT_REMINDER_MAX_MINUTES,
  ALERT_REMINDER_MIN_MINUTES,
  DEFAULT_MAX_REMINDERS,
  MAX_REMINDERS_MAX,
  MAX_REMINDERS_MIN,
  SNOOZE_MAX_MINUTES,
  SNOOZE_MIN_MINUTES,
  clampSnoozeMinutes,
  firstReminderAt,
  isSnoozeActive,
  nextReminderAtAfterSend,
  remainingSnoozeMs,
  shouldEscalateReminder,
  snoozedUntilFrom,
} from "./alerts";

describe("snooze helpers", () => {
  const now = new Date("2026-06-01T12:00:00Z");

  it("exposes the documented bounds (15m .. 30d) and reminder bounds", () => {
    expect(SNOOZE_MIN_MINUTES).toBe(15);
    expect(SNOOZE_MAX_MINUTES).toBe(30 * 24 * 60);
    expect(ALERT_REMINDER_MIN_MINUTES).toBe(1);
    expect(ALERT_REMINDER_MAX_MINUTES).toBe(1440);
    expect(MAX_REMINDERS_MIN).toBe(1);
    expect(MAX_REMINDERS_MAX).toBe(10);
    expect(DEFAULT_MAX_REMINDERS).toBe(3);
  });

  it("clamps durations into the supported range", () => {
    expect(clampSnoozeMinutes(1)).toBe(15);
    expect(clampSnoozeMinutes(60)).toBe(60);
    expect(clampSnoozeMinutes(999_999)).toBe(SNOOZE_MAX_MINUTES);
    expect(clampSnoozeMinutes(Number.NaN)).toBe(15);
    expect(clampSnoozeMinutes(15.6)).toBe(16);
  });

  it("computes the end timestamp from a duration", () => {
    expect(snoozedUntilFrom(60, now).toISOString()).toBe("2026-06-01T13:00:00.000Z");
    expect(snoozedUntilFrom(15, now).toISOString()).toBe("2026-06-01T12:15:00.000Z");
    expect(snoozedUntilFrom(999_999, now).getTime() - now.getTime()).toBe(
      SNOOZE_MAX_MINUTES * 60_000,
    );
  });

  it("treats snooze as active only strictly in the future", () => {
    expect(isSnoozeActive(null, now)).toBe(false);
    expect(isSnoozeActive(undefined, now)).toBe(false);
    expect(isSnoozeActive(new Date("2026-06-01T12:00:00Z"), now)).toBe(false);
    expect(isSnoozeActive(new Date("2026-06-01T11:59:59Z"), now)).toBe(false);
    expect(isSnoozeActive(new Date("2026-06-01T12:00:01Z"), now)).toBe(true);
    // ISO strings from JSON/API responses work too
    expect(isSnoozeActive("2026-06-01T12:30:00Z", now)).toBe(true);
    expect(isSnoozeActive("not-a-date", now)).toBe(false);
  });

  it("computes remaining snooze ms (0 when expired/absent)", () => {
    expect(remainingSnoozeMs(null, now)).toBe(0);
    expect(remainingSnoozeMs(new Date("2026-06-01T11:00:00Z"), now)).toBe(0);
    expect(remainingSnoozeMs(new Date("2026-06-01T12:45:00Z"), now)).toBe(45 * 60_000);
    expect(remainingSnoozeMs("2026-06-01T12:45:00Z", now)).toBe(45 * 60_000);
  });
});

describe("reminder timing helpers", () => {
  const now = new Date("2026-06-01T12:00:00Z");

  it("schedules the first reminder after the configured interval", () => {
    expect(firstReminderAt(now, 15)?.toISOString()).toBe("2026-06-01T12:15:00.000Z");
    expect(firstReminderAt(now, 1440)?.toISOString()).toBe("2026-06-02T12:00:00.000Z");
  });

  it("disables reminders when interval is null/zero or max is not positive", () => {
    expect(firstReminderAt(now, null)).toBeNull();
    expect(firstReminderAt(now, undefined)).toBeNull();
    expect(firstReminderAt(now, 0)).toBeNull();
    expect(firstReminderAt(now, -5)).toBeNull();
    expect(firstReminderAt(now, 15, 0)).toBeNull();
    expect(firstReminderAt(now, Number.NaN)).toBeNull();
  });

  it("advances to the next reminder until maxReminders is reached", () => {
    expect(nextReminderAtAfterSend(now, 1, 3, 15)?.toISOString()).toBe("2026-06-01T12:15:00.000Z");
    expect(nextReminderAtAfterSend(now, 2, 3, 15)?.toISOString()).toBe("2026-06-01T12:15:00.000Z");
    expect(nextReminderAtAfterSend(now, 3, 3, 15)).toBeNull();
    expect(nextReminderAtAfterSend(now, 1, 1, 15)).toBeNull();
    expect(nextReminderAtAfterSend(now, 1, 3, null)).toBeNull();
    expect(nextReminderAtAfterSend(now, 1, 3, 0)).toBeNull();
  });

  it("escalates with the first reminder only", () => {
    expect(shouldEscalateReminder(1)).toBe(true);
    expect(shouldEscalateReminder(2)).toBe(false);
    expect(shouldEscalateReminder(3)).toBe(false);
  });
});
