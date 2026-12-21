/**
 * Pure reminder state machine mirroring the SQL claim in
 * packages/db/src/ops.ts (claimDueReminders). Kept I/O-free so timing,
 * acknowledgement/resolution stops, snooze suppression and escalation
 * boundaries are unit-tested without a database.
 */
import { nextReminderAtAfterSend, shouldEscalateReminder } from "@staysgreen/db";

export interface ReminderState {
  remindersSent: number;
  maxReminders: number;
  alertReminderMinutes: number | null;
  nextReminderAt: Date | null;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  snoozedUntil: Date | null;
}

export interface ReminderClaim {
  /** 1-based number of the reminder being claimed. */
  reminderNumber: number;
  /** Next schedule timestamp (null once max reminders is reached). */
  nextReminderAt: Date | null;
  /** True when the escalation channel is notified with this reminder. */
  escalate: boolean;
}

/** Pure: should an incident's reminder be claimed at `now`? */
export function isReminderDue(state: ReminderState, now: Date): boolean {
  if (state.resolvedAt || state.acknowledgedAt) return false;
  if (state.alertReminderMinutes == null || state.alertReminderMinutes <= 0) return false;
  if (!Number.isFinite(state.maxReminders) || state.maxReminders <= 0) return false;
  if (state.remindersSent >= state.maxReminders) return false;
  if (state.snoozedUntil && state.snoozedUntil.getTime() > now.getTime()) return false;
  if (!state.nextReminderAt) return false;
  return state.nextReminderAt.getTime() <= now.getTime();
}

/**
 * Pure: computes the claim transition for one due reminder (increment count,
 * advance nextReminderAt or clear it at max, mark escalation on #1), or null
 * when nothing is due.
 */
export function planReminderClaim(state: ReminderState, now: Date): ReminderClaim | null {
  if (!isReminderDue(state, now)) return null;
  const reminderNumber = state.remindersSent + 1;
  return {
    reminderNumber,
    nextReminderAt: nextReminderAtAfterSend(
      now,
      reminderNumber,
      state.maxReminders,
      state.alertReminderMinutes,
    ),
    escalate: shouldEscalateReminder(reminderNumber),
  };
}
