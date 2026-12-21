/**
 * Pure helpers for the dashboard subscriber administration + suppression
 * endpoints: status derivation, query parsing, CSV escaping and suppression
 * query parsing. Route handlers stay thin and unit-testable.
 */
import type {
  StatusPageSubscriberStatus,
  StatusPageSubscriberStatusFilter,
} from "@staysgreen/db";

export function deriveSubscriberStatus(row: {
  confirmedAt: Date | null;
  unsubscribedAt: Date | null;
}): StatusPageSubscriberStatus {
  if (row.unsubscribedAt) return "unsubscribed";
  if (row.confirmedAt) return "confirmed";
  return "pending";
}

export interface ParsedSubscriberListQuery {
  status: StatusPageSubscriberStatusFilter;
  q: string | undefined;
  limit: number;
  offset: number;
}

const STATUS_FILTERS: StatusPageSubscriberStatusFilter[] = [
  "all",
  "confirmed",
  "pending",
  "unsubscribed",
];

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function parseNonNegativeInt(raw: string | undefined, fallback: number): number | null {
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

export function parseSubscriberListQuery(
  raw: Record<string, string | undefined>,
): ParseResult<ParsedSubscriberListQuery> {
  const status = (raw.status ?? "all") as StatusPageSubscriberStatusFilter;
  if (!STATUS_FILTERS.includes(status)) return { ok: false, error: "invalid_status" };
  const q = raw.q?.trim();
  if (q && q.length > 100) return { ok: false, error: "invalid_query" };
  const limit = parseNonNegativeInt(raw.limit, 25);
  if (limit === null || limit < 1) return { ok: false, error: "invalid_query" };
  const offset = parseNonNegativeInt(raw.offset, 0);
  if (offset === null) return { ok: false, error: "invalid_query" };
  return {
    ok: true,
    value: { status, q: q || undefined, limit: Math.min(limit, 100), offset },
  };
}

export interface ParsedSuppressionListQuery {
  q: string | undefined;
  limit: number;
  offset: number;
}

export function parseSuppressionListQuery(
  raw: Record<string, string | undefined>,
): ParseResult<ParsedSuppressionListQuery> {
  const q = raw.q?.trim();
  if (q && q.length > 100) return { ok: false, error: "invalid_query" };
  const limit = parseNonNegativeInt(raw.limit, 100);
  if (limit === null || limit < 1) return { ok: false, error: "invalid_query" };
  const offset = parseNonNegativeInt(raw.offset, 0);
  if (offset === null) return { ok: false, error: "invalid_query" };
  return {
    ok: true,
    value: { q: q || undefined, limit: Math.min(limit, 200), offset },
  };
}

/**
 * CSV cell escaping (RFC 4180) plus spreadsheet formula neutralization:
 * values starting with = + - @ TAB or CR are prefixed with an apostrophe so
 * Excel/Sheets never evaluates attacker-controlled e-mail text as a formula.
 */
export function csvCell(value: string | null | undefined): string {
  let text = value ?? "";
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replaceAll('"', '""')}"`;
  return text;
}

export interface SubscriberCsvRow {
  email: string;
  status: StatusPageSubscriberStatus;
  confirmedAt: Date | null;
  unsubscribedAt: Date | null;
  createdAt: Date;
}

function iso(value: Date | null): string {
  return value ? value.toISOString() : "";
}

/** Builds the full CSV document (header + rows, RFC 4180 CRLF endings). */
export function subscribersToCsv(rows: SubscriberCsvRow[]): string {
  const lines = ["email,status,confirmed_at,unsubscribed_at,created_at"];
  for (const row of rows) {
    lines.push(
      [
        csvCell(row.email),
        csvCell(row.status),
        csvCell(iso(row.confirmedAt)),
        csvCell(iso(row.unsubscribedAt)),
        csvCell(iso(row.createdAt)),
      ].join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
