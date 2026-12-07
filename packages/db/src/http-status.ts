/**
 * Compact expected-status grammar for HTTP monitors (shared contract between
 * the API validator and the worker's check executor).
 *
 * Spec grammar (case-insensitive, whitespace around tokens allowed):
 *
 *   spec   := token ("," token)*        — at least one token
 *   token  := code | class | range
 *   code   := 3-digit HTTP status, 100–599          e.g. "200", "404"
 *   class  := digit "xx", 1xx–5xx (case-insensitive) e.g. "2xx", "5XX"
 *   range  := code "-" code, inclusive, low ≤ high  e.g. "200-299"
 *
 * The full spec is a comma-separated MIX of tokens ("204,301", "2xx,404",
 * "200-299,4xx"). Semantics: the check is UP when the response status matches
 * ANY token.
 *
 * Default when the column is null/empty: "2xx" — success = 200–299, ≥400 down
 * as before (3xx final responses — i.e. a redirect target that itself does not
 * redirect — are down by default too; configure "2xx,3xx" to allow them).
 */

export const DEFAULT_EXPECTED_STATUS = "2xx";

export interface ExpectedStatusMatcher {
  /** Normalized display form of the spec (error messages, UI). */
  spec: string;
  matches: (status: number) => boolean;
}

export type ParseResult =
  | { ok: true; matcher: ExpectedStatusMatcher }
  | { ok: false; error: string };

const CODE = 0;
const CLASS = 1;
const RANGE = 2;

interface Token {
  kind: typeof CODE | typeof CLASS | typeof RANGE;
  /** CODE: the single status; CLASS: the class digit; RANGE: [low, high]. */
  a: number;
  b: number;
}

const tokenPattern = /^([1-5])(\d{2}|xx)(?:-([1-5]\d{2}))?$/i;

/**
 * Parses an expected-status spec. Pure: no I/O, no side effects, safe to use
 * from both the API validation layer and the worker.
 */
export function parseExpectedStatus(rawSpec: string | null | undefined): ParseResult {
  const spec = rawSpec?.trim() ? rawSpec.trim() : DEFAULT_EXPECTED_STATUS;
  if (spec.length > 200) {
    return { ok: false, error: "expected status spec is too long (max 200 chars)" };
  }
  const tokens: Token[] = [];
  for (const part of spec.split(",")) {
    const token = part.trim();
    const m = tokenPattern.exec(token);
    if (!m) {
      return {
        ok: false,
        error: `invalid expected status token "${token || spec}" — use a code ("200"), a class ("2xx") or an inclusive range ("200-299")`,
      };
    }
    if (m[3] !== undefined) {
      if (!/^\d{2}$/.test(m[2]!)) {
        return { ok: false, error: `invalid expected status range "${token}" — ranges need literal codes ("200-299", not "2xx-3xx")` };
      }
      const low = Number(`${m[1]}${m[2]}`);
      const high = Number(m[3]);
      if (low > high) {
        return { ok: false, error: `invalid expected status range "${token}" — start must be ≤ end` };
      }
      tokens.push({ kind: RANGE, a: low, b: high });
    } else if (/^xx$/i.test(m[2]!)) {
      // "Nxx" class (case-insensitive; lower-cased in the matcher spec)
      tokens.push({ kind: CLASS, a: Number(m[1]), b: 0 });
    } else {
      tokens.push({ kind: CODE, a: Number(`${m[1]}${m[2]}`), b: 0 });
    }
  }
  const matcher: ExpectedStatusMatcher = {
    spec: spec.replace(/\s+/g, "").toLowerCase(),
    matches: (status: number) =>
      tokens.some((t) =>
        t.kind === CODE
          ? status === t.a
          : t.kind === CLASS
            ? Math.floor(status / 100) === t.a
            : status >= t.a && status <= t.b,
      ),
  };
  return { ok: true, matcher };
}

/**
 * Validation-only helper for the API zod refine: true when the spec parses.
 * Rejects null/undefined only when the caller asks (null = default spec, so it
 * is accepted everywhere).
 */
export function isValidExpectedStatus(rawSpec: string | null | undefined): boolean {
  return parseExpectedStatus(rawSpec).ok;
}
