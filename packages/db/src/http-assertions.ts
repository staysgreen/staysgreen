/**
 * Structured HTTP response assertions (shared contract between the API
 * validator, the dashboard and the worker's check executor).
 *
 * Supported assertion types (discriminated on `type`):
 *
 * - json_path: evaluates a bounded JSONPath subset against a parsed JSON body.
 *   Supported path grammar:
 *     path     := "$" segment*
 *     segment  := "." key | "[" index "]" | "[" quoted-key "]"
 *     key      := [A-Za-z_$][A-Za-z0-9_$]*
 *     index    := 1-6 decimal digits (0-based array index)
 *     quoted-key := '...' or "..." with \\, \' \" and \/ escapes
 *   Root path "$" is allowed. No wildcards, filters, recursive descent or
 *   negative indexes. Path length is capped at 256 chars / 16 segments.
 * - header: case-insensitive response header name with equals/contains/exists/
 *   not_exists operators.
 * - body_regex: regular expression with optional case-insensitive flag. The
 *   pattern is capped at 512 chars and statically rejected when it contains
 *   backreferences, lookarounds or nested/quantified-alternation repetition
 *   (the classic catastrophic-backtracking shapes). The worker additionally
 *   bounds execution with a timeout and scans at most the first 1 MiB of the
 *   response body (see apps/monitor/src/checks/http-assertions.ts).
 * - body_size: minBytes/maxBytes byte length constraints (at least one bound,
 *   min <= max).
 */
export const HTTP_ASSERTIONS_MAX = 10;

export const HTTP_ASSERTION_LIMITS = {
  /** Maximum serialized JSON length of the whole array (defensive cap). */
  serializedMaxLength: 8_192,
  jsonPathMaxLength: 256,
  jsonPathMaxSegments: 16,
  expectedStringMaxLength: 512,
  headerNameMaxLength: 64,
  headerValueMaxLength: 512,
  regexPatternMaxLength: 512,
  /** Worker scans at most this many leading bytes of the response body. */
  regexBodyScanMaxBytes: 1_048_576,
  /** Worker hard timeout for evaluating one regex against the body. */
  regexTimeoutMs: 100,
  bodySizeMaxBound: 1_000_000_000,
  /** Largest `{m,n}` repetition count accepted in a regex pattern. */
  regexRepetitionMax: 1000,
} as const;

export type JsonPathOperator = "equals" | "not_equals" | "contains" | "exists" | "not_exists";
export type HeaderOperator = "equals" | "contains" | "exists" | "not_exists";
export type JsonAssertionValue = string | number | boolean;

export interface JsonPathAssertion {
  type: "json_path";
  path: string;
  operator: JsonPathOperator;
  /** Required for equals/not_equals/contains; omitted for exists/not_exists. */
  value?: JsonAssertionValue;
}

export interface HeaderAssertion {
  type: "header";
  name: string;
  operator: HeaderOperator;
  /** Required for equals/contains; omitted for exists/not_exists. */
  value?: string;
}

export interface BodyRegexAssertion {
  type: "body_regex";
  pattern: string;
  /** Optional case-insensitive flag; defaults to false. */
  ignoreCase?: boolean;
}

export interface BodySizeAssertion {
  type: "body_size";
  minBytes?: number;
  maxBytes?: number;
}

export type HttpAssertion = JsonPathAssertion | HeaderAssertion | BodyRegexAssertion | BodySizeAssertion;

// ---- JSONPath subset parser ----

export type JsonPathSegment =
  | { kind: "key"; key: string }
  | { kind: "index"; index: number };

export type JsonPathParseResult =
  | { ok: true; segments: JsonPathSegment[] }
  | { ok: false; error: string };

const IDENT_START = /[A-Za-z_$]/;
const IDENT_CHAR = /[A-Za-z0-9_$]/;

/**
 * Parses the supported JSONPath subset (see the file-level comment). Pure and
 * bounded: the path is at most HTTP_ASSERTION_LIMITS.jsonPathMaxLength chars
 * and at most jsonPathMaxSegments segments.
 */
export function parseJsonPath(path: string): JsonPathParseResult {
  if (typeof path !== "string" || path.length === 0) {
    return { ok: false, error: "path is required" };
  }
  if (path.length > HTTP_ASSERTION_LIMITS.jsonPathMaxLength) {
    return { ok: false, error: `path is too long (max ${HTTP_ASSERTION_LIMITS.jsonPathMaxLength} chars)` };
  }
  if (path[0] !== "$") {
    return { ok: false, error: 'path must start with "$"' };
  }
  const segments: JsonPathSegment[] = [];
  let i = 1;
  while (i < path.length) {
    const ch = path[i]!;
    if (ch === ".") {
      i += 1;
      if (i >= path.length) return { ok: false, error: 'path cannot end with "."' };
      if (!IDENT_START.test(path[i]!)) {
        return { ok: false, error: `invalid key after "." at position ${i}` };
      }
      const start = i;
      while (i < path.length && IDENT_CHAR.test(path[i]!)) i += 1;
      segments.push({ kind: "key", key: path.slice(start, i) });
    } else if (ch === "[") {
      i += 1;
      if (i >= path.length) return { ok: false, error: 'unterminated "["' };
      const quote = path[i]!;
      if (quote === "'" || quote === '"') {
        i += 1;
        let key = "";
        let closed = false;
        while (i < path.length) {
          const c = path[i]!;
          if (c === "\\") {
            const next = path[i + 1];
            if (next === undefined) return { ok: false, error: "unterminated escape in bracket key" };
            if (next === "\\" || next === "'" || next === '"' || next === "/") {
              key += next;
              i += 2;
              continue;
            }
            return { ok: false, error: `unsupported escape "\\${next}" in bracket key` };
          }
          if (c === quote) {
            closed = true;
            i += 1;
            break;
          }
          if (c.charCodeAt(0) < 0x20) {
            return { ok: false, error: "control characters are not allowed in bracket keys" };
          }
          key += c;
          i += 1;
        }
        if (!closed) return { ok: false, error: "unterminated bracket key" };
        if (path[i] !== "]") return { ok: false, error: 'expected "]" after bracket key' };
        i += 1;
        segments.push({ kind: "key", key });
      } else {
        const start = i;
        while (i < path.length && path[i]! >= "0" && path[i]! <= "9") i += 1;
        if (i === start) {
          return {
            ok: false,
            error: `invalid bracket selector at position ${start} — use [0], ['key'] or ["key"]`,
          };
        }
        if (path[i] !== "]") return { ok: false, error: 'expected "]" after array index' };
        if (i - start > 6) return { ok: false, error: "array index too large" };
        segments.push({ kind: "index", index: Number(path.slice(start, i)) });
        i += 1;
      }
    } else {
      return {
        ok: false,
        error: `unexpected character "${ch}" at position ${i} — use .key or [index]`,
      };
    }
    if (segments.length > HTTP_ASSERTION_LIMITS.jsonPathMaxSegments) {
      return {
        ok: false,
        error: `path has too many segments (max ${HTTP_ASSERTION_LIMITS.jsonPathMaxSegments})`,
      };
    }
  }
  return { ok: true, segments };
}

/**
 * Resolves already-parsed segments against a JSON value. Uses own-property
 * checks only (never walks prototypes) and requires arrays for index segments.
 */
export function resolveJsonPath(
  root: unknown,
  segments: readonly JsonPathSegment[],
): { found: boolean; value: unknown } {
  let current: unknown = root;
  for (const segment of segments) {
    if (segment.kind === "index") {
      if (!Array.isArray(current) || segment.index < 0 || segment.index >= current.length) {
        return { found: false, value: undefined };
      }
      current = current[segment.index];
    } else {
      if (current === null || typeof current !== "object" || Array.isArray(current)) {
        return { found: false, value: undefined };
      }
      if (!Object.prototype.hasOwnProperty.call(current, segment.key)) {
        return { found: false, value: undefined };
      }
      current = (current as Record<string, unknown>)[segment.key];
    }
  }
  return { found: true, value: current };
}

// ---- Regex safety ----

interface GroupFrame {
  containsRepetition: boolean;
  hasAlternation: boolean;
}

type RegexValidationResult = { ok: true } | { ok: false; error: string };

const QUANTIFIER_BRACE = /^\{(\d+)(?:,(\d*))?\}/;

/**
 * Conservative static check against catastrophic-backtracking regex shapes.
 * Rejects backreferences, lookarounds, nested quantifiers, quantified
 * alternation groups and huge `{m,n}` repeat counts. This is intentionally
 * conservative — the worker also enforces a runtime timeout.
 */
export function validateHttpRegexPattern(pattern: string, ignoreCase = false): RegexValidationResult {
  if (typeof pattern !== "string" || pattern.length === 0) {
    return { ok: false, error: "pattern is required" };
  }
  if (pattern.length > HTTP_ASSERTION_LIMITS.regexPatternMaxLength) {
    return {
      ok: false,
      error: `pattern is too long (max ${HTTP_ASSERTION_LIMITS.regexPatternMaxLength} chars)`,
    };
  }
  try {
    new RegExp(pattern, ignoreCase ? "i" : "");
  } catch (err) {
    return { ok: false, error: `invalid regular expression: ${err instanceof Error ? err.message : String(err)}` };
  }

  const frames: GroupFrame[] = [{ containsRepetition: false, hasAlternation: false }];
  const top = () => frames[frames.length - 1]!;
  let lastClosedGroup: GroupFrame | null = null;
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    const current = top();

    if (ch === "\\") {
      const next = pattern[i + 1];
      if (next === undefined) break;
      if (next >= "1" && next <= "9") {
        return { ok: false, error: "backreferences are not allowed" };
      }
      if (next === "k" && pattern[i + 2] === "<") {
        return { ok: false, error: "backreferences are not allowed" };
      }
      if (next === "d" || next === "w" || next === "s" || next === "D" || next === "W" || next === "S") {
        // escape class is a normal atom; quantifier may follow
      }
      if (next === "p" || next === "P") {
        // unicode property escape may carry {Name}; skip the braces
        if (pattern[i + 2] === "{") {
          const close = pattern.indexOf("}", i + 3);
          if (close !== -1) {
            lastClosedGroup = null;
            i = close + 1;
            continue;
          }
        }
      }
      lastClosedGroup = null;
      i += 2;
      continue;
    }

    if (ch === "[") {
      // Character class: swallow everything until the matching unescaped ].
      lastClosedGroup = null;
      i += 1;
      while (i < pattern.length) {
        if (pattern[i] === "\\") {
          i += 2;
          continue;
        }
        if (pattern[i] === "]") {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === "(") {
      if (
        pattern.startsWith("(?=", i) ||
        pattern.startsWith("(?!", i) ||
        pattern.startsWith("(?<=", i) ||
        pattern.startsWith("(?<!", i)
      ) {
        return { ok: false, error: "lookarounds are not allowed" };
      }
      lastClosedGroup = null;
      frames.push({ containsRepetition: false, hasAlternation: false });
      if (pattern.startsWith("(?:", i)) {
        i += 3;
      } else if (pattern.startsWith("(?<", i)) {
        // named capture group: skip (?<name>
        const close = pattern.indexOf(">", i + 3);
        i = close === -1 ? i + 1 : close + 1;
      } else {
        i += 1;
      }
      continue;
    }

    if (ch === ")") {
      if (frames.length > 1) {
        const closed = frames.pop()!;
        const parent = top();
        if (closed.containsRepetition) parent.containsRepetition = true;
        if (closed.hasAlternation) parent.hasAlternation = true;
        lastClosedGroup = closed;
      }
      i += 1;
      continue;
    }

    if (ch === "|") {
      current.hasAlternation = true;
      lastClosedGroup = null;
      i += 1;
      continue;
    }

    if (ch === "*" || ch === "+" || ch === "?" || ch === "{") {
      let end = i + 1;
      let min = -1;
      let max = -1;
      let isQuantifier = true;
      if (ch === "{") {
        const m = QUANTIFIER_BRACE.exec(pattern.slice(i));
        if (!m) {
          isQuantifier = false;
        } else {
          min = Number(m[1]);
          max = m[2] === undefined ? min : m[2] === "" ? Number.POSITIVE_INFINITY : Number(m[2]);
          end = i + m[0].length;
        }
      }
      if (!isQuantifier) {
        lastClosedGroup = null;
        i += 1;
        continue;
      }
      if (pattern[end] === "?") end += 1; // lazy marker
      if (lastClosedGroup) {
        if (lastClosedGroup.containsRepetition) {
          return { ok: false, error: "nested quantifiers are not allowed (e.g. (a+)+)" };
        }
        if (lastClosedGroup.hasAlternation) {
          return { ok: false, error: "quantified alternation groups are not allowed (e.g. (a|b)+)" };
        }
      }
      if (
        (min > HTTP_ASSERTION_LIMITS.regexRepetitionMax) ||
        (Number.isFinite(max) && max > HTTP_ASSERTION_LIMITS.regexRepetitionMax)
      ) {
        return {
          ok: false,
          error: `repetition count is too large (max ${HTTP_ASSERTION_LIMITS.regexRepetitionMax})`,
        };
      }
      current.containsRepetition = true;
      lastClosedGroup = null;
      i = end;
      continue;
    }

    lastClosedGroup = null;
    i += 1;
  }
  return { ok: true };
}
