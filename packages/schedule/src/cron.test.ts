import { describe, expect, it } from "vitest";
import {
  CRON_SYNTAX_HELP,
  formatDateTimeInZone,
  formatRelativeTime,
  formatRunDuration,
  isValidTimeZone,
  nextCronRun,
  nextRunSummary,
  previousCronRun,
  validateCronExpression,
  validateTimeZone,
} from "./cron";

describe("validateCronExpression", () => {
  it("accepts standard 5-field hourly/daily/weekly expressions", () => {
    for (const expr of [
      "*/15 * * * *",
      "0 * * * *",
      "0 2 * * *",
      "30 4 * * 1",
      "0 9 1,15 * 1-5",
      "0 0 * JAN SUN",
    ]) {
      expect(validateCronExpression(expr)).toEqual({ ok: true });
    }
  });

  it("tolerates extra whitespace", () => {
    expect(validateCronExpression("  0   2  *  *  * ")).toEqual({ ok: true });
  });

  it("rejects wrong field counts and macros with a helpful message", () => {
    const four = validateCronExpression("* * * *");
    expect(four.ok).toBe(false);
    expect(four.error).toContain("5 fields");
    expect(four.error).toContain("Example");

    const six = validateCronExpression("0 0 2 * * *");
    expect(six.ok).toBe(false);
    expect(six.error).toContain("got 6");

    const macro = validateCronExpression("@daily");
    expect(macro.ok).toBe(false);
    expect(macro.error).toContain("5 fields");

    const empty = validateCronExpression("   ");
    expect(empty.ok).toBe(false);
    expect(empty.error).toContain("Enter a cron expression");
  });

  it("rejects out-of-range values with the parser's reason", () => {
    const badMinute = validateCronExpression("61 * * * *");
    expect(badMinute.ok).toBe(false);
    expect(badMinute.error).toContain("Invalid cron expression");
    expect(badMinute.error).toContain("61");

    const badHour = validateCronExpression("0 25 * * *");
    expect(badHour.ok).toBe(false);
  });

  it("rejects overlong expressions", () => {
    expect(validateCronExpression("0".repeat(130)).ok).toBe(false);
  });

  it("documents supported syntax", () => {
    expect(CRON_SYNTAX_HELP).toContain("minute hour day-of-month month day-of-week");
    expect(validateCronExpression("not a cron").error).toContain("5 fields");
  });
});

describe("timezone validation", () => {
  it("accepts IANA zones and UTC", () => {
    expect(validateTimeZone("UTC")).toEqual({ ok: true });
    expect(validateTimeZone("Europe/Berlin")).toEqual({ ok: true });
    expect(validateTimeZone("America/New_York")).toEqual({ ok: true });
    expect(isValidTimeZone(" Asia/Tokyo ")).toBe(true);
  });

  it("rejects empty and unknown zones with examples", () => {
    expect(validateTimeZone("").error).toContain("IANA timezone");
    const bad = validateTimeZone("Mars/Olympus");
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("Unknown timezone");
    expect(bad.error).toContain("UTC");
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone("x".repeat(101))).toBe(false);
  });
});

describe("cron run calculation (timezone + DST aware)", () => {
  it("computes previous and next for hourly/daily/weekly schedules in UTC", () => {
    const now = new Date("2026-06-15T10:30:00Z");
    expect(previousCronRun("*/15 * * * *", "UTC", now)?.toISOString()).toBe("2026-06-15T10:30:00.000Z");
    expect(nextCronRun("*/15 * * * *", "UTC", now)?.toISOString()).toBe("2026-06-15T10:45:00.000Z");

    expect(previousCronRun("0 * * * *", "UTC", now)?.toISOString()).toBe("2026-06-15T10:00:00.000Z");
    expect(nextCronRun("0 * * * *", "UTC", now)?.toISOString()).toBe("2026-06-15T11:00:00.000Z");

    expect(previousCronRun("0 2 * * *", "UTC", now)?.toISOString()).toBe("2026-06-15T02:00:00.000Z");
    expect(nextCronRun("0 2 * * *", "UTC", now)?.toISOString()).toBe("2026-06-16T02:00:00.000Z");

    // Monday 04:30 UTC weekly
    expect(previousCronRun("30 4 * * 1", "UTC", now)?.toISOString()).toBe("2026-06-15T04:30:00.000Z");
    expect(nextCronRun("30 4 * * 1", "UTC", now)?.toISOString()).toBe("2026-06-22T04:30:00.000Z");
  });

  it("includes a run exactly at now in previousCronRun (inclusive)", () => {
    const exact = new Date("2026-06-15T02:00:00Z");
    expect(previousCronRun("0 2 * * *", "UTC", exact)?.toISOString()).toBe(exact.toISOString());
    expect(nextCronRun("0 2 * * *", "UTC", exact)?.toISOString()).toBe("2026-06-16T02:00:00.000Z");
  });

  it("converts scheduled local times through the IANA timezone", () => {
    const now = new Date("2026-06-01T12:00:00Z");
    // 02:00 Europe/Berlin (CEST, UTC+2) = 00:00 UTC
    expect(nextCronRun("0 2 * * *", "Europe/Berlin", now)?.toISOString()).toBe("2026-06-02T00:00:00.000Z");
    expect(previousCronRun("0 2 * * *", "Europe/Berlin", now)?.toISOString()).toBe("2026-06-01T00:00:00.000Z");

    // 02:00 America/New_York (EDT, UTC-4) = 06:00 UTC
    expect(nextCronRun("0 2 * * *", "America/New_York", now)?.toISOString()).toBe("2026-06-02T06:00:00.000Z");
  });

  it("handles spring-forward DST gaps sensibly (nonexistent local time shifts forward)", () => {
    // 2026-03-29 02:00 does not exist in Europe/Berlin (clocks jump 02:00 → 03:00).
    const beforeGap = new Date("2026-03-29T00:30:00Z"); // 01:30 CET
    expect(nextCronRun("0 2 * * *", "Europe/Berlin", beforeGap)?.toISOString()).toBe(
      "2026-03-29T01:00:00.000Z", // 03:00 CEST
    );

    // 2026-03-08 02:30 does not exist in America/New_York; runs at 03:30 EDT.
    const nyBeforeGap = new Date("2026-03-08T06:00:00Z"); // 01:00 EST
    expect(nextCronRun("30 2 * * *", "America/New_York", nyBeforeGap)?.toISOString()).toBe(
      "2026-03-08T07:30:00.000Z", // 03:30 EDT
    );
  });

  it("handles fall-back DST without skipping the local schedule", () => {
    // 2026-11-01 America/New_York clocks repeat 01:00–02:00; the 01:30 run
    // still occurs (at one of the two 01:30 instants) and the next day is normal.
    const beforeFallback = new Date("2026-11-01T04:00:00Z"); // 00:00 EDT
    const next = nextCronRun("30 1 * * *", "America/New_York", beforeFallback);
    expect(next).not.toBeNull();
    expect(next!.toISOString()).toBe("2026-11-01T05:30:00.000Z"); // 01:30 EDT
    const nextDay = nextCronRun("30 1 * * *", "America/New_York", new Date("2026-11-01T12:00:00Z"));
    expect(nextDay?.toISOString()).toBe("2026-11-02T06:30:00.000Z"); // 01:30 EST
  });

  it("returns null for invalid expressions/timezones instead of throwing", () => {
    expect(nextCronRun("not a cron", "UTC")).toBeNull();
    expect(previousCronRun("0 2 * * *", "Mars/Olympus")).toBeNull();
    expect(nextCronRun("0 0 2 * * *", "UTC")).toBeNull();
    expect(previousCronRun("* * * *", "UTC")).toBeNull();
  });
});

describe("UI formatting helpers", () => {
  it("formats date/time deterministically in the schedule timezone", () => {
    const date = new Date("2026-12-21T01:00:00Z");
    expect(formatDateTimeInZone(date, "UTC")).toBe("Mon, Dec 21, 2026, 01:00");
    expect(formatDateTimeInZone(date, "Europe/Berlin")).toBe("Mon, Dec 21, 2026, 02:00");
    // invalid timezone falls back to UTC
    expect(formatDateTimeInZone(date, "Not/AZone")).toBe("Mon, Dec 21, 2026, 01:00");
  });

  it("builds a human-readable next-run summary with absolute time + relative distance", () => {
    const now = new Date("2026-12-20T18:50:00Z");
    const summary = nextRunSummary("0 2 * * *", "Europe/Berlin", now);
    expect(summary?.nextRun.toISOString()).toBe("2026-12-21T01:00:00.000Z");
    expect(summary?.label).toBe(
      "Mon, Dec 21, 2026, 02:00 (Europe/Berlin) · in 6h 10m",
    );
    expect(nextRunSummary("61 * * * *", "UTC", now)).toBeNull();
    expect(nextRunSummary("0 2 * * *", "Not/AZone", now)).toBeNull();
    expect(nextRunSummary("0 2 * * *", "", now)?.timeZone).toBe("UTC");
  });

  it("formats relative times for future and past", () => {
    const now = new Date("2026-12-21T00:00:00Z");
    expect(formatRelativeTime(new Date("2026-12-21T00:00:00.500Z"), now)).toBe("now");
    expect(formatRelativeTime(new Date("2026-12-21T00:00:45Z"), now)).toBe("in 45s");
    expect(formatRelativeTime(new Date("2026-12-21T00:07:00Z"), now)).toBe("in 7m");
    expect(formatRelativeTime(new Date("2026-12-21T02:05:00Z"), now)).toBe("in 2h 5m");
    expect(formatRelativeTime(new Date("2026-12-23T00:00:00Z"), now)).toBe("in 2d");
    expect(formatRelativeTime(new Date("2026-12-20T23:30:00Z"), now)).toBe("30m ago");
    expect(formatRelativeTime(new Date("2026-12-18T00:00:00Z"), now)).toBe("3d ago");
    expect(formatRelativeTime("not-a-date", now)).toBe("unknown");
    expect(formatRelativeTime(new Date("2026-12-21T03:00:00Z"), now)).toBe("in 3h");
  });

  it("formats completed run durations", () => {
    expect(formatRunDuration(null)).toBeNull();
    expect(formatRunDuration(undefined)).toBeNull();
    expect(formatRunDuration(-1)).toBeNull();
    expect(formatRunDuration(450)).toBe("450ms");
    expect(formatRunDuration(1234)).toBe("1.2s");
    expect(formatRunDuration(10_000)).toBe("10s");
    expect(formatRunDuration(65_000)).toBe("1m 5s");
    expect(formatRunDuration(120_000)).toBe("2m");
    expect(formatRunDuration(3_725_000)).toBe("1h 2m");
    expect(formatRunDuration(7_200_000)).toBe("2h");
  });
});
