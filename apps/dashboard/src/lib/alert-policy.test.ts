import { describe, expect, it } from "vitest";
import {
  NO_ESCALATION_CHANNEL,
  SNOOZE_MAX_MINUTES,
  SNOOZE_MIN_MINUTES,
  SNOOZE_PRESETS,
  buildSnoozePayload,
  describeReminderPolicy,
  formatCountdown,
  formatReminderInterval,
  isSnoozeActive,
  parseReminderPolicy,
  remainingSnoozeMs,
} from "./alert-policy";

const NOW = Date.parse("2026-06-01T12:00:00Z");

describe("snooze state + countdown helpers", () => {
  it("offers only bounded presets (15m..30d)", () => {
    expect(SNOOZE_PRESETS.length).toBeGreaterThan(3);
    for (const preset of SNOOZE_PRESETS) {
      expect(preset.minutes).toBeGreaterThanOrEqual(SNOOZE_MIN_MINUTES);
      expect(preset.minutes).toBeLessThanOrEqual(SNOOZE_MAX_MINUTES);
    }
    expect(SNOOZE_PRESETS[0]!.minutes).toBe(15);
    expect(SNOOZE_PRESETS[SNOOZE_PRESETS.length - 1]!.minutes).toBe(43200);
  });

  it("detects active vs expired snoozes", () => {
    expect(isSnoozeActive(null, NOW)).toBe(false);
    expect(isSnoozeActive(undefined, NOW)).toBe(false);
    expect(isSnoozeActive("2026-06-01T12:00:00Z", NOW)).toBe(false);
    expect(isSnoozeActive("2026-06-01T12:00:01Z", NOW)).toBe(true);
    expect(isSnoozeActive(new Date("2026-06-01T13:00:00Z"), NOW)).toBe(true);
    expect(isSnoozeActive("bad-date", NOW)).toBe(false);
  });

  it("computes remaining milliseconds safely", () => {
    expect(remainingSnoozeMs(null, NOW)).toBe(0);
    expect(remainingSnoozeMs("2026-06-01T11:00:00Z", NOW)).toBe(0);
    expect(remainingSnoozeMs("2026-06-01T12:30:00Z", NOW)).toBe(30 * 60_000);
  });

  it("formats countdowns compactly", () => {
    expect(formatCountdown(0)).toBe("0s");
    expect(formatCountdown(-1000)).toBe("0s");
    expect(formatCountdown(45_000)).toBe("45s");
    expect(formatCountdown(61_000)).toBe("1m 1s");
    expect(formatCountdown(15 * 60_000)).toBe("15m");
    expect(formatCountdown(90 * 60_000)).toBe("1h 30m");
    expect(formatCountdown(4 * 3600_000)).toBe("4h");
    expect(formatCountdown(50 * 3600_000)).toBe("2d 2h");
    expect(formatCountdown(48 * 3600_000)).toBe("2d");
    // active snooze just before expiry still shows something
    expect(formatCountdown(1)).toBe("1s");
  });

  it("builds clamped snooze payloads with trimmed/nullable reason", () => {
    expect(buildSnoozePayload(60, "  deploy window  ")).toEqual({
      durationMinutes: 60,
      reason: "deploy window",
    });
    expect(buildSnoozePayload(5, "   ")).toEqual({ durationMinutes: 15, reason: null });
    expect(buildSnoozePayload(999_999, null)).toEqual({ durationMinutes: 43200, reason: null });
    expect(buildSnoozePayload(Number.NaN)).toEqual({ durationMinutes: 15, reason: null });
    expect(buildSnoozePayload(60, "x".repeat(600)).reason).toHaveLength(500);
  });
});

describe("reminder policy helpers", () => {
  it("formats intervals and policy descriptions", () => {
    expect(formatReminderInterval(null)).toBe("off");
    expect(formatReminderInterval(15)).toBe("15m");
    expect(formatReminderInterval(60)).toBe("1h");
    expect(formatReminderInterval(90)).toBe("1h 30m");
    expect(formatReminderInterval(1440)).toBe("1d");
    expect(formatReminderInterval(1500)).toBe("1d 1h");
    expect(describeReminderPolicy(null, 3)).toBe("Reminders off");
    expect(describeReminderPolicy(15, 3, "Ops Slack")).toBe("Every 15m · max 3 · escalates to Ops Slack");
    expect(describeReminderPolicy(60, 2, null)).toBe("Every 1h · max 2");
  });

  it("parses valid reminder form values", () => {
    expect(
      parseReminderPolicy({
        alertReminderMinutes: "15",
        maxReminders: "3",
        escalationChannelId: "channel-1",
      }),
    ).toEqual({
      ok: true,
      payload: { alertReminderMinutes: 15, maxReminders: 3, escalationChannelId: "channel-1" },
    });
    expect(
      parseReminderPolicy({
        alertReminderMinutes: "",
        maxReminders: "",
        escalationChannelId: NO_ESCALATION_CHANNEL,
      }),
    ).toEqual({
      ok: true,
      payload: { alertReminderMinutes: null, maxReminders: 3, escalationChannelId: null },
    });
    expect(
      parseReminderPolicy({
        alertReminderMinutes: "1440",
        maxReminders: "10",
        escalationChannelId: "",
      }),
    ).toEqual({
      ok: true,
      payload: { alertReminderMinutes: 1440, maxReminders: 10, escalationChannelId: null },
    });
  });

  it("rejects invalid bounds, fractions and escalation without an interval", () => {
    const bad = [
      { alertReminderMinutes: "0", maxReminders: "3", escalationChannelId: "none" },
      { alertReminderMinutes: "1441", maxReminders: "3", escalationChannelId: "none" },
      { alertReminderMinutes: "15.5", maxReminders: "3", escalationChannelId: "none" },
      { alertReminderMinutes: "abc", maxReminders: "3", escalationChannelId: "none" },
      { alertReminderMinutes: "15", maxReminders: "0", escalationChannelId: "none" },
      { alertReminderMinutes: "15", maxReminders: "11", escalationChannelId: "none" },
      { alertReminderMinutes: "15", maxReminders: "1.5", escalationChannelId: "none" },
      { alertReminderMinutes: "", maxReminders: "3", escalationChannelId: "channel-1" },
    ];
    for (const input of bad) {
      const result = parseReminderPolicy(input);
      expect(result.ok, JSON.stringify(input)).toBe(false);
      if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
    }
  });
});
