import { Resolver } from "node:dns/promises";
import type { CheckOutcome } from "@staysgreen/db";

/** Record types a dns monitor can query (constrained by API validation too). */
export const DNS_RECORD_TYPES = ["A", "AAAA", "CNAME", "MX", "TXT", "NS"] as const;
export type DnsRecordType = (typeof DNS_RECORD_TYPES)[number];

/**
 * DNS check: resolves `hostname` for the given record type with node:dns.
 * Pure Node — no external binaries, no extra dependencies.
 *
 * Semantics (documented in the PR):
 * - resolution failure (NXDOMAIN, NODATA, timeout, SERVFAIL, ...) → ok: false
 * - `expectedValue` set → the answer set must match:
 *     - A / AAAA / CNAME / NS: EXACT match — the expected value must equal one
 *       of the returned records (case-insensitive, because domain names and IP
 *       literals have no case). Multiple answers are fine as long as one
 *       matches (round-robin A records, CDN CNAMEs).
 *     - MX / TXT: CONTAINS-ANY — the expected value must appear (case-
 *       insensitive substring) inside at least one returned record. MX answers
 *       are normalized to "priority exchange" and TXT to the joined string
 *       chunks, so `10 mail.example.com` and SPF text both match naturally.
 * - no `expectedValue` → any healthy answer counts as up; the resolved values
 *   are still reported in the outcome `message` so the UI (check rows) shows
 *   what the record resolved to — "last resolved value" for free.
 * - long answers are truncated in messages (TXT records can be huge); the
 *   truncation is message-level only, matching never sees it.
 */
export interface DnsCheckOptions {
  /** Optional assertion; null/undefined means "any answer is healthy". */
  expectedValue?: string | null;
}

/**
 * Answers the query and returns the raw records normalized to strings:
 * A/AAAA → addresses, CNAME/NS → names, MX → "priority exchange",
 * TXT → the record's string chunks joined together.
 */
export type DnsResolveFn = (hostname: string, recordType: DnsRecordType) => Promise<string[]>;

/** Max characters of answer text kept in the outcome message. */
const MAX_MESSAGE_LEN = 500;

/** Creates the real resolver used in production. Injectable in tests. */
export function createDnsResolver(timeoutMs: number): DnsResolveFn {
  return async (hostname, recordType) => {
    // tries: 2 gives one retry against a flaky recursive resolver before
    // the check reports down; the Resolver-level timeout bounds each attempt.
    const resolver = new Resolver({ timeout: timeoutMs, tries: 2 });
    switch (recordType) {
      case "A":
        return resolver.resolve4(hostname);
      case "AAAA":
        return resolver.resolve6(hostname);
      case "CNAME":
        return resolver.resolveCname(hostname);
      case "MX":
        return (await resolver.resolveMx(hostname)).map((mx) => `${mx.priority} ${mx.exchange}`);
      case "TXT":
        return (await resolver.resolveTxt(hostname)).map((chunks) => chunks.join(""));
      case "NS":
        return resolver.resolveNs(hostname);
    }
  };
}

function describeFailure(recordType: DnsRecordType, err: NodeJS.ErrnoException, timeoutMs: number): string {
  switch (err.code) {
    case "ENOTFOUND":
      return `${recordType} query failed: domain not found (NXDOMAIN)`;
    case "ENODATA":
      return `${recordType} query failed: no ${recordType} records for this domain (NODATA)`;
    case "ETIMEDOUT":
    case "ETIMEOUT":
      return `${recordType} query timed out after ${timeoutMs}ms`;
    default:
      return `${recordType} query failed: ${err.message}`;
  }
}

function truncate(text: string): string {
  return text.length > MAX_MESSAGE_LEN ? `${text.slice(0, MAX_MESSAGE_LEN)}…` : text;
}

function answerSummary(answers: string[]): string {
  return truncate(answers.join(", "));
}

export async function runDnsCheck(
  hostname: string,
  recordType: DnsRecordType,
  timeoutMs: number,
  options: DnsCheckOptions = {},
  resolve: DnsResolveFn | undefined = undefined,
): Promise<CheckOutcome> {
  const started = performance.now();
  const query = resolve ?? createDnsResolver(timeoutMs);

  let answers: string[];
  try {
    answers = await query(hostname, recordType);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    return {
      ok: false,
      responseTimeMs: Math.round(performance.now() - started),
      error: describeFailure(recordType, e, timeoutMs),
    };
  }
  const responseTimeMs = Math.round(performance.now() - started);

  if (answers.length === 0) {
    // An empty but successful answer is the same as NODATA: nothing to be up for.
    return { ok: false, responseTimeMs, error: `${recordType} query returned no records` };
  }

  const expected = options.expectedValue?.trim();
  if (expected != null && expected.length > 0) {
    const normalized = expected.toLowerCase();
    const list = recordType === "MX" || recordType === "TXT" ? containsAny(answers, normalized) : exactMatch(answers, normalized);
    if (!list) {
      return {
        ok: false,
        responseTimeMs,
        error: `${recordType} record does not match expected "${truncate(expected)}" — got ${answerSummary(answers)}`,
      };
    }
  }

  // Report what the record resolved to; check rows surface it as the
  // "last resolved value". On assertion success mention that it matched.
  const message =
    expected != null && expected.length > 0
      ? `${recordType} ${answerSummary(answers)} (matches expected)`
      : `${recordType} ${answerSummary(answers)}`;
  return { ok: true, responseTimeMs, error: null, message };
}

/** Case-insensitive exact match against any returned record; a trailing dot (absolute DNS name form) is ignored. */
function exactMatch(answers: string[], expected: string): boolean {
  return answers.some((a) => stripTrailingDot(a) === stripTrailingDot(expected));
}

function stripTrailingDot(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, "");
}

/** Case-insensitive substring match inside any returned record (MX/TXT). */
function containsAny(answers: string[], expected: string): boolean {
  return answers.some((a) => a.toLowerCase().includes(expected));
}
