import { CronExpressionParser } from "cron-parser";

/**
 * Cron-aware push schedules — pure, timezone/DST-aware helpers.
 *
 * Supported syntax is standard 5-field cron:
 *   minute hour day-of-month month day-of-week
 * Each field supports `*`, comma lists (`1,15`), ranges (`1-5`) and steps
 * (`* /5`, `1-30/5`); month and weekday names (JAN-DEC, SUN-SAT) are accepted.
 * Macros (`@daily`) and 6-field (seconds) expressions are rejected so every
 * stored schedule has the same semantics.
 */
export const DEFAULT_CRON_TIMEZONE = "UTC";

export const CRON_SYNTAX_HELP =
  '5-field cron: minute hour day-of-month month day-of-week (e.g. "0 2 * * *" = daily at 02:00). Supports *, lists (1,15), ranges (1-5), steps (*/5) and month/weekday names (JAN-DEC, SUN-SAT).';

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

function normalizeCronExpression(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/** Validate a 5-field cron expression with a helpful, user-facing error. */
export function validateCronExpression(value: string): ValidationResult {
  if (typeof value !== "string") {
    return { ok: false, error: "Cron expression must be a string." };
  }
  const expr = normalizeCronExpression(value);
  if (!expr) {
    return { ok: false, error: `Enter a cron expression. ${CRON_SYNTAX_HELP}` };
  }
  if (expr.length > 120) {
    return { ok: false, error: "Cron expression is too long (max 120 characters)." };
  }
  const fields = expr.split(" ");
  if (fields.length !== 5) {
    return {
      ok: false,
      error: `Cron expression must have 5 fields (minute hour day-of-month month day-of-week); got ${fields.length}. Example: "0 2 * * *" (daily at 02:00).`,
    };
  }
  try {
    const parsed = CronExpressionParser.parse(expr, {
      // Fixed reference date keeps validation deterministic and fast.
      currentDate: new Date("2026-01-01T00:00:00Z"),
      tz: DEFAULT_CRON_TIMEZONE,
    });
    const next = parsed.next().toDate();
    if (Number.isNaN(next.getTime())) {
      return { ok: false, error: "Cron expression never produces a next run." };
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Invalid cron expression: ${message}` };
  }
}

/** True when `value` is an IANA timezone name understood by Intl. */
export function isValidTimeZone(value: string): boolean {
  if (typeof value !== "string") return false;
  const tz = value.trim();
  if (!tz || tz.length > 100) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/** Validate an IANA timezone name (defaults to UTC where a schedule needs one). */
export function validateTimeZone(value: string): ValidationResult {
  const tz = typeof value === "string" ? value.trim() : "";
  if (!tz) {
    return { ok: false, error: "Enter an IANA timezone such as UTC or Europe/Berlin." };
  }
  if (!isValidTimeZone(tz)) {
    return {
      ok: false,
      error: `Unknown timezone "${tz}". Use an IANA name such as UTC, Europe/Berlin or America/New_York.`,
    };
  }
  return { ok: true };
}

function parseCron(expression: string, timeZone: string, from: Date) {
  const expr = normalizeCronExpression(expression);
  const fields = expr.split(" ");
  if (fields.length !== 5) return null;
  const tz = timeZone?.trim() || DEFAULT_CRON_TIMEZONE;
  if (!isValidTimeZone(tz)) return null;
  return CronExpressionParser.parse(expr, { currentDate: from, tz });
}

/**
 * Next scheduled instant strictly after `from` (or null when invalid).
 * DST gaps/overlaps are handled by cron-parser's timezone engine.
 */
export function nextCronRun(
  expression: string,
  timeZone: string = DEFAULT_CRON_TIMEZONE,
  from: Date = new Date(),
): Date | null {
  try {
    const parsed = parseCron(expression, timeZone, from);
    if (!parsed) return null;
    const next = parsed.next().toDate();
    return Number.isNaN(next.getTime()) ? null : next;
  } catch {
    return null;
  }
}

/**
 * Most recent scheduled instant at or before `now` (inclusive), or null.
 * cron-parser's `prev()` includes a run exactly at `currentDate`.
 */
export function previousCronRun(
  expression: string,
  timeZone: string = DEFAULT_CRON_TIMEZONE,
  now: Date = new Date(),
): Date | null {
  try {
    // Shifting the reference by 1ms makes cron-parser's strictly-before
    // `prev()` inclusive of an occurrence exactly at `now`.
    const parsed = parseCron(expression, timeZone, new Date(now.getTime() + 1));
    if (!parsed) return null;
    let candidate = parsed.prev().toDate();
    if (Number.isNaN(candidate.getTime())) return null;

    // cron-parser's backward iteration skips runs whose local clock time falls
    // in a DST spring-forward gap (e.g. 02:00 Europe/Berlin on 2026-03-29,
    // which its forward iterator shifts to 03:00). Advance from the candidate
    // through any skipped occurrence up to `now`.
    for (let guard = 0; guard < 1000; guard++) {
      const after = nextCronRun(expression, timeZone, candidate);
      if (!after || after.getTime() > now.getTime()) break;
      candidate = after;
    }
    return candidate.getTime() <= now.getTime() ? candidate : null;
  } catch {
    return null;
  }
}

/** Deterministic, locale-independent date/time label in the schedule timezone. */
export function formatDateTimeInZone(date: Date, timeZone: string): string {
  const tz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_CRON_TIMEZONE;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/** Compact relative distance between `now` and `target` ("in 2h 5m", "3d ago"). */
export function formatRelativeTime(target: Date | string, now: Date = new Date()): string {
  const date = typeof target === "string" ? new Date(target) : target;
  const diff = date.getTime() - now.getTime();
  if (Number.isNaN(diff)) return "unknown";
  const abs = Math.abs(diff);
  if (abs < 1000) return "now";

  let text: string;
  if (abs < 60_000) {
    text = `${Math.round(abs / 1000)}s`;
  } else if (abs < 3_600_000) {
    text = `${Math.floor(abs / 60_000)}m`;
  } else if (abs < 86_400_000) {
    const h = Math.floor(abs / 3_600_000);
    const m = Math.floor((abs % 3_600_000) / 60_000);
    text = m > 0 ? `${h}h ${m}m` : `${h}h`;
  } else {
    const d = Math.floor(abs / 86_400_000);
    const h = Math.floor((abs % 86_400_000) / 3_600_000);
    text = h > 0 ? `${d}d ${h}h` : `${d}d`;
  }
  return diff > 0 ? `in ${text}` : `${text} ago`;
}

/** Humanized duration of a completed push run ("1.2s", "2m 5s", "1h 2m"). */
export function formatRunDuration(ms: number | null | undefined): string | null {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) {
    const seconds = ms / 1000;
    const rounded = seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds);
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}s`;
  }
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 3600) {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export interface NextRunSummary {
  nextRun: Date;
  timeZone: string;
  /** e.g. "Mon, Dec 21, 2026, 02:00 (Europe/Berlin) · in 6h 10m" */
  label: string;
}

/** Human-readable next expected run for a cron schedule (null when invalid). */
export function nextRunSummary(
  expression: string,
  timeZone: string = DEFAULT_CRON_TIMEZONE,
  now: Date = new Date(),
): NextRunSummary | null {
  if (!validateCronExpression(expression).ok) return null;
  const tz = timeZone?.trim() || DEFAULT_CRON_TIMEZONE;
  if (!validateTimeZone(tz).ok) return null;
  const nextRun = nextCronRun(expression, tz, now);
  if (!nextRun) return null;
  const relative = formatRelativeTime(nextRun, now);
  return {
    nextRun,
    timeZone: tz,
    label: `${formatDateTimeInZone(nextRun, tz)} (${tz}) · ${relative}`,
  };
}
