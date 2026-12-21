import { describe, expect, it } from "vitest";
import { isReminderDue, planReminderClaim, type ReminderState } from "./reminders";

const now = new Date("2026-06-01T12:00:00Z");

function state(overrides: Partial<ReminderState> = {}): ReminderState {
  return {
    remindersSent: 0,
    maxReminders: 3,
    alertReminderMinutes: 15,
    nextReminderAt: new Date("2026-06-01T11:59:00Z"),
    acknowledgedAt: null,
    resolvedAt: null,
    snoozedUntil: null,
    ...overrides,
  };
}

describe("isReminderDue", () => {
  it("is due when open, unacknowledged, unsnoozed and nextReminderAt <= now", () => {
    expect(isReminderDue(state(), now)).toBe(true);
    expect(isReminderDue(state({ nextReminderAt: now }), now)).toBe(true);
  });

  it("is not due before nextReminderAt or without a schedule", () => {
    expect(isReminderDue(state({ nextReminderAt: new Date("2026-06-01T12:00:01Z") }), now)).toBe(false);
    expect(isReminderDue(state({ nextReminderAt: null }), now)).toBe(false);
  });

  it("stops immediately on acknowledgement or resolution", () => {
    expect(isReminderDue(state({ acknowledgedAt: new Date("2026-06-01T11:00:00Z") }), now)).toBe(false);
    expect(isReminderDue(state({ resolvedAt: new Date("2026-06-01T11:00:00Z") }), now)).toBe(false);
  });

  it("is suppressed while snoozed, and resumes automatically after expiry", () => {
    expect(isReminderDue(state({ snoozedUntil: new Date("2026-06-01T12:00:01Z") }), now)).toBe(false);
    expect(isReminderDue(state({ snoozedUntil: now }), now)).toBe(true);
    expect(isReminderDue(state({ snoozedUntil: new Date("2026-06-01T11:59:59Z") }), now)).toBe(true);
  });

  it("is off when reminders disabled or max reached", () => {
    expect(isReminderDue(state({ alertReminderMinutes: null }), now)).toBe(false);
    expect(isReminderDue(state({ alertReminderMinutes: 0 }), now)).toBe(false);
    expect(isReminderDue(state({ maxReminders: 0 }), now)).toBe(false);
    expect(isReminderDue(state({ remindersSent: 3, maxReminders: 3 }), now)).toBe(false);
    expect(isReminderDue(state({ remindersSent: 4, maxReminders: 3 }), now)).toBe(false);
  });
});

describe("planReminderClaim", () => {
  it("returns null when not due", () => {
    expect(planReminderClaim(state({ acknowledgedAt: now }), now)).toBeNull();
    expect(planReminderClaim(state({ nextReminderAt: null }), now)).toBeNull();
  });

  it("increments the reminder number, escalates on #1 and advances nextReminderAt", () => {
    expect(planReminderClaim(state({ remindersSent: 0 }), now)).toEqual({
      reminderNumber: 1,
      nextReminderAt: new Date("2026-06-01T12:15:00Z"),
      escalate: true,
    });
    expect(planReminderClaim(state({ remindersSent: 1 }), now)).toEqual({
      reminderNumber: 2,
      nextReminderAt: new Date("2026-06-01T12:15:00Z"),
      escalate: false,
    });
  });

  it("clears nextReminderAt after the last allowed reminder", () => {
    expect(planReminderClaim(state({ remindersSent: 2, maxReminders: 3 }), now)).toEqual({
      reminderNumber: 3,
      nextReminderAt: null,
      escalate: false,
    });
    expect(planReminderClaim(state({ remindersSent: 0, maxReminders: 1 }), now)).toEqual({
      reminderNumber: 1,
      nextReminderAt: null,
      escalate: true,
    });
  });

  it("honours custom intervals", () => {
    const claim = planReminderClaim(state({ alertReminderMinutes: 90 }), now);
    expect(claim?.nextReminderAt).toEqual(new Date("2026-06-01T13:30:00Z"));
  });
});
