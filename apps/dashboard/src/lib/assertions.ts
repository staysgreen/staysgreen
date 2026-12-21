/**
 * Pure helpers for the HTTP response assertions editor (create/edit monitor
 * form). Kept free of React/Next imports so they can be unit-tested directly.
 *
 * The API/Zod schema remains authoritative; these checks mirror the documented
 * limits so the form can show inline errors before submitting.
 */

export const MAX_HTTP_ASSERTIONS = 10;

export const ASSERTION_LIMITS = {
  pathMaxLength: 256,
  pathMaxSegments: 16,
  valueMaxLength: 512,
  headerNameMaxLength: 64,
  headerValueMaxLength: 512,
  regexPatternMaxLength: 512,
  regexRepetitionMax: 1000,
  bodySizeMaxBound: 1_000_000_000,
  serializedMaxLength: 8_192,
} as const;

export type AssertionType = "json_path" | "header" | "body_regex" | "body_size";
export type JsonPathOperator = "equals" | "not_equals" | "contains" | "exists" | "not_exists";
export type HeaderOperator = "equals" | "contains" | "exists" | "not_exists";
export type JsonValueKind = "string" | "number" | "boolean";

export interface JsonPathAssertionPayload {
  type: "json_path";
  path: string;
  operator: JsonPathOperator;
  value?: string | number | boolean;
}

export interface HeaderAssertionPayload {
  type: "header";
  name: string;
  operator: HeaderOperator;
  value?: string;
}

export interface BodyRegexAssertionPayload {
  type: "body_regex";
  pattern: string;
  ignoreCase?: boolean;
}

export interface BodySizeAssertionPayload {
  type: "body_size";
  minBytes?: number;
  maxBytes?: number;
}

export type HttpAssertionPayload =
  | JsonPathAssertionPayload
  | HeaderAssertionPayload
  | BodyRegexAssertionPayload
  | BodySizeAssertionPayload;

/** One editable assertion row (all fields as strings for controlled inputs). */
export interface AssertionRow {
  id: string;
  type: AssertionType;
  path: string;
  jsonOperator: JsonPathOperator;
  jsonValueKind: JsonValueKind;
  jsonValue: string;
  headerName: string;
  headerOperator: HeaderOperator;
  headerValue: string;
  regexPattern: string;
  regexIgnoreCase: boolean;
  minBytes: string;
  maxBytes: string;
}

export interface AssertionRowErrors {
  path?: string;
  value?: string;
  headerName?: string;
  headerValue?: string;
  pattern?: string;
  minBytes?: string;
  maxBytes?: string;
  general?: string;
}

let rowSequence = 0;
function nextRowId(): string {
  rowSequence += 1;
  return `assertion-row-${rowSequence}`;
}

export function createEmptyAssertionRow(type: AssertionType = "json_path", id = nextRowId()): AssertionRow {
  return {
    id,
    type,
    path: "",
    jsonOperator: "equals",
    jsonValueKind: "string",
    jsonValue: "",
    headerName: "",
    headerOperator: "equals",
    headerValue: "",
    regexPattern: "",
    regexIgnoreCase: false,
    minBytes: "",
    maxBytes: "",
  };
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Converts monitor `httpAssertions` from the API into editor rows. Defensive
 * against missing/unknown shapes (ignores malformed entries).
 */
export function assertionsFromMonitor(assertions: unknown): AssertionRow[] {
  if (!Array.isArray(assertions)) return [];
  const rows: AssertionRow[] = [];
  for (let index = 0; index < assertions.length; index += 1) {
    const raw = assertions[index];
    if (!raw || typeof raw !== "object") continue;
    const value = raw as Record<string, unknown>;
    // Deterministic ids keep server-rendered and hydrated markup identical
    // (the module-level counter is only for rows added after hydration).
    const id = `assertion-existing-${index}`;
    switch (value.type) {
      case "json_path": {
        const kind: JsonValueKind =
          typeof value.value === "number" ? "number" : typeof value.value === "boolean" ? "boolean" : "string";
        rows.push({
          ...createEmptyAssertionRow("json_path", id),
          path: asString(value.path),
          jsonOperator: isJsonPathOperator(value.operator) ? value.operator : "equals",
          jsonValueKind: kind,
          jsonValue:
            value.value === undefined || value.value === null
              ? ""
              : typeof value.value === "string"
                ? value.value
                : String(value.value),
        });
        break;
      }
      case "header":
        rows.push({
          ...createEmptyAssertionRow("header", id),
          headerName: asString(value.name),
          headerOperator: isHeaderOperator(value.operator) ? value.operator : "equals",
          headerValue: asString(value.value),
        });
        break;
      case "body_regex":
        rows.push({
          ...createEmptyAssertionRow("body_regex", id),
          regexPattern: asString(value.pattern),
          regexIgnoreCase: value.ignoreCase === true,
        });
        break;
      case "body_size":
        rows.push({
          ...createEmptyAssertionRow("body_size", id),
          minBytes: typeof value.minBytes === "number" ? String(value.minBytes) : "",
          maxBytes: typeof value.maxBytes === "number" ? String(value.maxBytes) : "",
        });
        break;
      default:
        break;
    }
  }
  return rows;
}

function isJsonPathOperator(value: unknown): value is JsonPathOperator {
  return (
    value === "equals" ||
    value === "not_equals" ||
    value === "contains" ||
    value === "exists" ||
    value === "not_exists"
  );
}

function isHeaderOperator(value: unknown): value is HeaderOperator {
  return value === "equals" || value === "contains" || value === "exists" || value === "not_exists";
}

export function jsonPathNeedsValue(operator: JsonPathOperator): boolean {
  return operator !== "exists" && operator !== "not_exists";
}

export function headerNeedsValue(operator: HeaderOperator): boolean {
  return operator === "equals" || operator === "contains";
}

/** Mirrors the API/worker JSONPath subset parser for inline validation. */
export function validateJsonPathSubset(path: string): string | null {
  if (path.length === 0) return "Path is required";
  if (path.length > ASSERTION_LIMITS.pathMaxLength) {
    return `Path is too long (max ${ASSERTION_LIMITS.pathMaxLength} chars)`;
  }
  if (!path.startsWith("$")) return 'Path must start with "$"';
  const identStart = /[A-Za-z_$]/;
  const identChar = /[A-Za-z0-9_$]/;
  let segments = 0;
  let i = 1;
  while (i < path.length) {
    const ch = path[i]!;
    if (ch === ".") {
      i += 1;
      if (i >= path.length) return 'Path cannot end with "."';
      if (!identStart.test(path[i]!)) {
        return `Invalid key after "." at position ${i}`;
      }
      while (i < path.length && identChar.test(path[i]!)) i += 1;
      segments += 1;
    } else if (ch === "[") {
      i += 1;
      if (i >= path.length) return 'Unterminated "["';
      const quote = path[i]!;
      if (quote === "'" || quote === '"') {
        i += 1;
        let closed = false;
        while (i < path.length) {
          const c = path[i]!;
          if (c === "\\") {
            const next = path[i + 1];
            if (next === undefined) return "Unterminated escape in bracket key";
            if (next !== "\\" && next !== "'" && next !== '"' && next !== "/") {
              return `Unsupported escape "\\${next}" in bracket key`;
            }
            i += 2;
            continue;
          }
          if (c === quote) {
            closed = true;
            i += 1;
            break;
          }
          if (c.charCodeAt(0) < 0x20) return "Control characters are not allowed in bracket keys";
          i += 1;
        }
        if (!closed) return "Unterminated bracket key";
        if (path[i] !== "]") return 'Expected "]" after bracket key';
        i += 1;
        segments += 1;
      } else {
        const start = i;
        while (i < path.length && path[i]! >= "0" && path[i]! <= "9") i += 1;
        if (i === start) return "Invalid bracket selector — use [0], ['key'] or [\"key\"]";
        if (path[i] !== "]") return 'Expected "]" after array index';
        if (i - start > 6) return "Array index too large";
        i += 1;
        segments += 1;
      }
    } else {
      return `Unexpected character "${ch}" at position ${i} — use .key or [index]`;
    }
    if (segments > ASSERTION_LIMITS.pathMaxSegments) {
      return `Path has too many segments (max ${ASSERTION_LIMITS.pathMaxSegments})`;
    }
  }
  return null;
}

const QUANTIFIER_BRACE = /^\{(\d+)(?:,(\d*))?\}/;

/** Mirrors packages/db/src/http-assertions.ts regex safety rules. */
export function validateRegexClient(pattern: string, ignoreCase: boolean): string | null {
  if (pattern.length === 0) return "Pattern is required";
  if (pattern.length > ASSERTION_LIMITS.regexPatternMaxLength) {
    return `Pattern is too long (max ${ASSERTION_LIMITS.regexPatternMaxLength} chars)`;
  }
  try {
    new RegExp(pattern, ignoreCase ? "i" : "");
  } catch (err) {
    return `Invalid regular expression: ${err instanceof Error ? err.message : String(err)}`;
  }
  interface Frame {
    containsRepetition: boolean;
    hasAlternation: boolean;
  }
  const frames: Frame[] = [{ containsRepetition: false, hasAlternation: false }];
  const top = () => frames[frames.length - 1]!;
  let lastClosedGroup: Frame | null = null;
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    const current = top();
    if (ch === "\\") {
      const next = pattern[i + 1];
      if (next === undefined) break;
      if (next >= "1" && next <= "9") return "Backreferences are not allowed";
      if (next === "k" && pattern[i + 2] === "<") return "Backreferences are not allowed";
      if ((next === "p" || next === "P") && pattern[i + 2] === "{") {
        const close = pattern.indexOf("}", i + 3);
        if (close !== -1) {
          lastClosedGroup = null;
          i = close + 1;
          continue;
        }
      }
      lastClosedGroup = null;
      i += 2;
      continue;
    }
    if (ch === "[") {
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
        return "Lookarounds are not allowed";
      }
      lastClosedGroup = null;
      frames.push({ containsRepetition: false, hasAlternation: false });
      if (pattern.startsWith("(?:", i)) {
        i += 3;
      } else if (pattern.startsWith("(?<", i)) {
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
      if (pattern[end] === "?") end += 1;
      if (lastClosedGroup) {
        if (lastClosedGroup.containsRepetition) {
          return "Nested quantifiers are not allowed (e.g. (a+)+)";
        }
        if (lastClosedGroup.hasAlternation) {
          return "Quantified alternation groups are not allowed (e.g. (a|b)+)";
        }
      }
      if (min > ASSERTION_LIMITS.regexRepetitionMax || (Number.isFinite(max) && max > ASSERTION_LIMITS.regexRepetitionMax)) {
        return `Repetition count is too large (max ${ASSERTION_LIMITS.regexRepetitionMax})`;
      }
      current.containsRepetition = true;
      lastClosedGroup = null;
      i = end;
      continue;
    }
    lastClosedGroup = null;
    i += 1;
  }
  return null;
}

function parseBodySizeBound(
  raw: string,
  label: "Minimum" | "Maximum",
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: undefined };
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: `${label} must be a whole number of bytes` };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value > ASSERTION_LIMITS.bodySizeMaxBound) {
    return { ok: false, error: `${label} must be at most ${ASSERTION_LIMITS.bodySizeMaxBound} bytes` };
  }
  return { ok: true, value };
}

/** Client-side validation for one row; empty object = valid. */
export function validateAssertionRow(row: AssertionRow): AssertionRowErrors {
  const errors: AssertionRowErrors = {};
  switch (row.type) {
    case "json_path": {
      const pathError = validateJsonPathSubset(row.path.trim());
      if (pathError) errors.path = pathError;
      if (jsonPathNeedsValue(row.jsonOperator)) {
        if (row.jsonValueKind === "number") {
          const trimmed = row.jsonValue.trim();
          if (trimmed === "" || !Number.isFinite(Number(trimmed))) {
            errors.value = "Enter a valid number";
          }
        }
      }
      break;
    }
    case "header": {
      const name = row.headerName.trim();
      if (name.length === 0) {
        errors.headerName = "Header name is required";
      } else if (name.length > ASSERTION_LIMITS.headerNameMaxLength) {
        errors.headerName = `Header name is too long (max ${ASSERTION_LIMITS.headerNameMaxLength} chars)`;
      } else if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) {
        errors.headerName = "Header name must be a valid HTTP token (no spaces or colons)";
      }
      if (headerNeedsValue(row.headerOperator) && row.headerValue.length > ASSERTION_LIMITS.headerValueMaxLength) {
        errors.headerValue = `Header value is too long (max ${ASSERTION_LIMITS.headerValueMaxLength} chars)`;
      }
      break;
    }
    case "body_regex": {
      const patternError = validateRegexClient(row.regexPattern, row.regexIgnoreCase);
      if (patternError) errors.pattern = patternError;
      break;
    }
    case "body_size": {
      const min = parseBodySizeBound(row.minBytes, "Minimum");
      const max = parseBodySizeBound(row.maxBytes, "Maximum");
      if (!min.ok) errors.minBytes = min.error;
      if (!max.ok) errors.maxBytes = max.error;
      if (min.ok && max.ok) {
        if (min.value === undefined && max.value === undefined) {
          errors.minBytes = "Enter a minimum or maximum body size";
        } else if (min.value !== undefined && max.value !== undefined && min.value > max.value) {
          errors.maxBytes = "Maximum must be greater than or equal to minimum";
        }
      }
      break;
    }
  }
  return errors;
}

/** Validates all rows, returning only rows with at least one error. */
export function validateAssertionRows(rows: AssertionRow[]): Record<string, AssertionRowErrors> {
  const result: Record<string, AssertionRowErrors> = {};
  for (const row of rows) {
    const errors = validateAssertionRow(row);
    if (Object.keys(errors).length > 0) result[row.id] = errors;
  }
  return result;
}

export function hasAssertionErrors(errors: Record<string, AssertionRowErrors>): boolean {
  return Object.keys(errors).length > 0;
}

function parseJsonValue(row: AssertionRow): string | number | boolean {
  switch (row.jsonValueKind) {
    case "number":
      return Number(row.jsonValue.trim());
    case "boolean":
      return row.jsonValue.trim().toLowerCase() === "true";
    default:
      return row.jsonValue;
  }
}

/**
 * Converts rows to the API payload shape (drops irrelevant fields per type,
 * trims names/paths, omits empty body-size bounds). Returns null when empty.
 */
export function assertionsToPayload(rows: AssertionRow[]): HttpAssertionPayload[] | null {
  if (rows.length === 0) return null;
  const result: HttpAssertionPayload[] = [];
  for (const row of rows) {
    switch (row.type) {
      case "json_path": {
        const payload: JsonPathAssertionPayload = {
          type: "json_path",
          path: row.path.trim(),
          operator: row.jsonOperator,
        };
        if (jsonPathNeedsValue(row.jsonOperator)) {
          payload.value = parseJsonValue(row);
        }
        result.push(payload);
        break;
      }
      case "header": {
        const payload: HeaderAssertionPayload = {
          type: "header",
          name: row.headerName.trim(),
          operator: row.headerOperator,
        };
        if (headerNeedsValue(row.headerOperator)) {
          payload.value = row.headerValue;
        }
        result.push(payload);
        break;
      }
      case "body_regex":
        result.push({
          type: "body_regex",
          pattern: row.regexPattern,
          ignoreCase: row.regexIgnoreCase,
        });
        break;
      case "body_size": {
        const payload: BodySizeAssertionPayload = { type: "body_size" };
        const min = parseBodySizeBound(row.minBytes, "Minimum");
        const max = parseBodySizeBound(row.maxBytes, "Maximum");
        if (min.ok && min.value !== undefined) payload.minBytes = min.value;
        if (max.ok && max.value !== undefined) payload.maxBytes = max.value;
        result.push(payload);
        break;
      }
    }
  }
  return result;
}

/** Mirrors the API's serialized-size cap for the whole assertions array. */
export function assertionsSerializedSizeError(rows: AssertionRow[]): string | null {
  const payload = assertionsToPayload(rows);
  if (!payload) return null;
  if (JSON.stringify(payload).length > ASSERTION_LIMITS.serializedMaxLength) {
    return `Assertions payload is too large (max ${ASSERTION_LIMITS.serializedMaxLength} chars). Shorten values or remove assertions.`;
  }
  return null;
}

/** Short human summary used on the monitor detail page. */
export function summarizeAssertion(assertion: HttpAssertionPayload): string {
  switch (assertion.type) {
    case "json_path": {
      const opLabel: Record<JsonPathOperator, string> = {
        equals: "=",
        not_equals: "≠",
        contains: "contains",
        exists: "exists",
        not_exists: "missing",
      };
      const value = assertion.value === undefined ? "" : ` ${JSON.stringify(assertion.value)}`;
      return `${assertion.path} ${opLabel[assertion.operator]}${value}`;
    }
    case "header": {
      const opLabel: Record<HeaderOperator, string> = {
        equals: "=",
        contains: "contains",
        exists: "exists",
        not_exists: "missing",
      };
      const value = assertion.value === undefined ? "" : ` ${JSON.stringify(assertion.value)}`;
      return `${assertion.name} ${opLabel[assertion.operator]}${value}`;
    }
    case "body_regex":
      return `/${assertion.pattern}/${assertion.ignoreCase ? "i" : ""}`;
    case "body_size": {
      if (assertion.minBytes !== undefined && assertion.maxBytes !== undefined) {
        return `${assertion.minBytes}–${assertion.maxBytes} bytes`;
      }
      if (assertion.minBytes !== undefined) return `≥ ${assertion.minBytes} bytes`;
      if (assertion.maxBytes !== undefined) return `≤ ${assertion.maxBytes} bytes`;
      return "size";
    }
  }
}
