/**
 * Pure evaluator for structured HTTP response assertions (runs after the
 * status assertion on the final response of a redirect chain).
 *
 * Each assertion returns `null` when it passes or a short human-readable
 * failure reason. The first failing assertion wins; the caller stores the
 * returned reason on the failed check row.
 *
 * Safety bounds (enforced here defensively even though the API validates the
 * same rules via @staysgreen/db):
 * - JSONPath subset parsed with a bounded parser (max 256 chars / 16 segments,
 *   own-property lookups only) and evaluated on JSON.parse output (no eval).
 * - body_regex pattern <= 512 chars; invalid, backreference/lookaround/nested
 *   quantifier/quantified-alternation patterns are rejected before compiling;
 *   matching runs in a dedicated vm context with a 100 ms timeout and only on
 *   the first 1 MiB of the response body.
 * - body_size compares the exact response byte length (UTF-8 body bytes from
 *   the fetch response).
 * - Response bodies are read at most once and shared across assertions.
 */
import vm from "node:vm";
import {
  HTTP_ASSERTION_LIMITS,
  parseJsonPath,
  resolveJsonPath,
  validateHttpRegexPattern,
  type BodyRegexAssertion,
  type BodySizeAssertion,
  type HeaderAssertion,
  type HttpAssertion,
  type JsonPathAssertion,
} from "@staysgreen/db";

export interface AssertionResponse {
  /** Fetch Response headers (case-insensitive lookups). */
  headers: Pick<Headers, "get" | "has">;
  /** Lazy body reader; called at most once by the evaluator. */
  bodyBytes: () => Promise<Uint8Array>;
}

type JsonParseOutcome = { ok: true; value: unknown } | { ok: false };

interface BodyReaders {
  bytes: () => Promise<Uint8Array>;
  text: () => Promise<string>;
  json: () => Promise<JsonParseOutcome>;
  regexText: () => Promise<string>;
}

function createBodyReaders(readBytes: () => Promise<Uint8Array>): BodyReaders {
  let bytesPromise: Promise<Uint8Array> | null = null;
  let textPromise: Promise<string> | null = null;
  let jsonPromise: Promise<JsonParseOutcome> | null = null;
  let regexTextPromise: Promise<string> | null = null;
  const bytes = () => (bytesPromise ??= readBytes());
  const text = () =>
    (textPromise ??= bytes().then((b) => new TextDecoder().decode(b)));
  return {
    bytes,
    text,
    json: () =>
      (jsonPromise ??= text().then((raw): JsonParseOutcome => {
        try {
          return { ok: true, value: JSON.parse(raw) as unknown };
        } catch {
          return { ok: false };
        }
      })),
    regexText: () =>
      (regexTextPromise ??= bytes().then((b) => {
        const limit = HTTP_ASSERTION_LIMITS.regexBodyScanMaxBytes;
        const slice = b.byteLength > limit ? b.subarray(0, limit) : b;
        return new TextDecoder().decode(slice);
      })),
  };
}

function preview(value: unknown): string {
  let rendered: string;
  try {
    rendered = JSON.stringify(value);
  } catch {
    rendered = String(value);
  }
  if (rendered === undefined) rendered = String(value);
  if (rendered.length > 120) rendered = `${rendered.slice(0, 117)}…`;
  return rendered;
}

function previewText(value: string): string {
  return value.length > 120 ? `${value.slice(0, 117)}…` : value;
}

function valueEquals(actual: unknown, expected: string | number | boolean): boolean {
  return typeof actual === typeof expected && actual === expected;
}

function valueContains(actual: unknown, expected: string | number | boolean): boolean {
  if (typeof actual === "string" && typeof expected === "string") {
    return actual.includes(expected);
  }
  if (Array.isArray(actual)) {
    return actual.some((item) => typeof item === typeof expected && item === expected);
  }
  return false;
}

let regexContext: vm.Context | null = null;
let regexScript: vm.Script | null = null;

/**
 * Evaluates a validated regex against `input` inside a separate vm context
 * with a hard timeout. The pattern is passed as a string variable to
 * `new RegExp` (never interpolated into code), so patterns cannot execute JS.
 */
function runRegexBounded(
  pattern: string,
  flags: string,
  input: string,
): { ok: true; matched: boolean } | { ok: false; error: string } {
  try {
    if (!regexContext || !regexScript) {
      regexContext = vm.createContext({ pattern: "", flags: "", input: "", matched: false });
      regexScript = new vm.Script("matched = new RegExp(pattern, flags).test(input)");
    }
    const sandbox = regexContext as unknown as Record<string, unknown>;
    sandbox.pattern = pattern;
    sandbox.flags = flags;
    sandbox.input = input;
    sandbox.matched = false;
    regexScript.runInContext(regexContext, {
      timeout: HTTP_ASSERTION_LIMITS.regexTimeoutMs,
    });
    return { ok: true, matched: sandbox.matched === true };
  } catch (err) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: unknown }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT"
    ) {
      return {
        ok: false,
        error: `regex evaluation timed out after ${HTTP_ASSERTION_LIMITS.regexTimeoutMs} ms`,
      };
    }
    return {
      ok: false,
      error: `regex could not be evaluated: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function assertionLabel(assertion: HttpAssertion): string {
  if (!assertion || typeof assertion !== "object") return "invalid assertion";
  switch (assertion.type) {
    case "json_path":
      return `json_path ${typeof assertion.path === "string" ? assertion.path : "?"}`;
    case "header":
      return `header "${
        typeof assertion.name === "string" && assertion.name.length > 0 ? assertion.name : "?"
      }"`;
    case "body_regex":
      return `body_regex /${previewText(String(assertion.pattern ?? ""))}/${
        assertion.ignoreCase ? "i" : ""
      }`;
    case "body_size":
      return "body_size";
    default:
      return `unknown type "${String((assertion as { type?: unknown }).type)}"`;
  }
}

async function evaluateJsonPath(
  assertion: JsonPathAssertion,
  body: BodyReaders,
): Promise<string | null> {
  if (typeof assertion.path !== "string") return "invalid path configuration";
  const parsedPath = parseJsonPath(assertion.path);
  if (!parsedPath.ok) return `invalid path: ${parsedPath.error}`;
  if (
    assertion.operator !== "equals" &&
    assertion.operator !== "not_equals" &&
    assertion.operator !== "contains" &&
    assertion.operator !== "exists" &&
    assertion.operator !== "not_exists"
  ) {
    return `unsupported operator "${String((assertion as { operator?: unknown }).operator)}"`;
  }
  const parsedBody = await body.json();
  if (!parsedBody.ok) return "response body is not valid JSON";
  const resolved = resolveJsonPath(parsedBody.value, parsedPath.segments);

  if (assertion.operator === "exists") {
    return resolved.found ? null : "path not found";
  }
  if (assertion.operator === "not_exists") {
    return resolved.found ? `path exists (value: ${preview(resolved.value)})` : null;
  }
  if (assertion.value === undefined) return "expected value is not configured";
  if (!resolved.found) return "path not found";
  if (assertion.operator === "equals") {
    return valueEquals(resolved.value, assertion.value)
      ? null
      : `expected value ${JSON.stringify(assertion.value)}, got ${preview(resolved.value)}`;
  }
  if (assertion.operator === "not_equals") {
    return !valueEquals(resolved.value, assertion.value)
      ? null
      : `expected value not to equal ${JSON.stringify(assertion.value)}, got ${preview(resolved.value)}`;
  }
  if (assertion.operator === "contains") {
    return valueContains(resolved.value, assertion.value)
      ? null
      : `expected value ${preview(resolved.value)} to contain ${JSON.stringify(assertion.value)}`;
  }
  return `unsupported operator "${String((assertion as { operator?: unknown }).operator)}"`;
}

function evaluateHeader(assertion: HeaderAssertion, headers: AssertionResponse["headers"]): string | null {
  if (typeof assertion.name !== "string" || assertion.name.length === 0) {
    return "invalid header name configuration";
  }
  if (
    assertion.operator !== "equals" &&
    assertion.operator !== "contains" &&
    assertion.operator !== "exists" &&
    assertion.operator !== "not_exists"
  ) {
    return `unsupported operator "${String((assertion as { operator?: unknown }).operator)}"`;
  }
  const actual = headers.get(assertion.name);
  if (assertion.operator === "exists") {
    return actual !== null ? null : `header "${assertion.name}" not found`;
  }
  if (assertion.operator === "not_exists") {
    if (actual === null) return null;
    return actual.length > 0
      ? `header "${assertion.name}" is present (value "${previewText(actual)}")`
      : `header "${assertion.name}" is present`;
  }
  if (typeof assertion.value !== "string") return "expected value is not configured";
  if (actual === null) return `header "${assertion.name}" not found`;
  if (assertion.operator === "equals") {
    return actual === assertion.value
      ? null
      : `expected "${assertion.value}", got "${previewText(actual)}"`;
  }
  if (assertion.operator === "contains") {
    return actual.includes(assertion.value)
      ? null
      : `expected "${previewText(actual)}" to contain "${assertion.value}"`;
  }
  return `unsupported operator "${String((assertion as { operator?: unknown }).operator)}"`;
}

async function evaluateBodyRegex(
  assertion: BodyRegexAssertion,
  body: BodyReaders,
): Promise<string | null> {
  if (typeof assertion.pattern !== "string") return "invalid pattern configuration";
  const ignoreCase = assertion.ignoreCase === true;
  const validation = validateHttpRegexPattern(assertion.pattern, ignoreCase);
  if (!validation.ok) return validation.error;
  const input = await body.regexText();
  const result = runRegexBounded(assertion.pattern, ignoreCase ? "i" : "", input);
  if (!result.ok) return result.error;
  if (result.matched) return null;
  return `pattern /${previewText(assertion.pattern)}/${ignoreCase ? "i" : ""} did not match response body`;
}

async function evaluateBodySize(assertion: BodySizeAssertion, body: BodyReaders): Promise<string | null> {
  const { minBytes, maxBytes } = assertion;
  if (minBytes === undefined && maxBytes === undefined) {
    return "body_size requires minBytes or maxBytes";
  }
  const bytes = await body.bytes();
  const size = bytes.byteLength;
  if (minBytes !== undefined && size < minBytes) {
    return `body size ${size} bytes is below minimum ${minBytes} bytes`;
  }
  if (maxBytes !== undefined && size > maxBytes) {
    return `body size ${size} bytes exceeds maximum ${maxBytes} bytes`;
  }
  return null;
}

async function evaluateOne(
  assertion: HttpAssertion,
  response: AssertionResponse,
  body: BodyReaders,
): Promise<string | null> {
  if (!assertion || typeof assertion !== "object") return "invalid assertion";
  switch (assertion.type) {
    case "json_path":
      return evaluateJsonPath(assertion, body);
    case "header":
      return evaluateHeader(assertion, response.headers);
    case "body_regex":
      return evaluateBodyRegex(assertion, body);
    case "body_size":
      return evaluateBodySize(assertion, body);
    default:
      return `unsupported assertion type "${String((assertion as { type?: unknown }).type)}"`;
  }
}

/**
 * Evaluates assertions in order. Returns `null` when all pass, otherwise a
 * human-readable reason prefixed with the 1-based assertion index and label,
 * e.g. `assertion 2 (json_path $.status): expected value "ok", got "down"`.
 * Never throws for assertion failures; unexpected exceptions are converted to
 * a failure reason as well.
 */
export async function evaluateHttpAssertions(
  assertions: readonly HttpAssertion[] | null | undefined,
  response: AssertionResponse,
): Promise<string | null> {
  if (!assertions || assertions.length === 0) return null;
  const body = createBodyReaders(response.bodyBytes);
  for (let index = 0; index < assertions.length; index += 1) {
    const assertion = assertions[index]!;
    const prefix = `assertion ${index + 1} (${assertionLabel(assertion)})`;
    try {
      const reason = await evaluateOne(assertion, response, body);
      if (reason !== null) return `${prefix}: ${reason}`;
    } catch (err) {
      return `${prefix}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  return null;
}
