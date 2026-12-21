import type { CheckOutcome, HttpAssertion } from "@staysgreen/db";
import { parseExpectedStatus } from "@staysgreen/db";
import { evaluateHttpAssertions } from "./http-assertions";

export interface KeywordOptions {
  keyword: string;
  invert: boolean;
}

/**
 * Advanced HTTP request options (http monitors only). All optional: a plain
 * monitor behaves exactly like the classic check (GET, no headers/body,
 * expected status "2xx").
 */
export interface HttpCheckOptions {
  keyword?: KeywordOptions | null;
  /** HTTP method; default GET. GET/HEAD never carry a body (fetch spec). */
  method?: string | null;
  /** Extra request headers, name→value. */
  headers?: Record<string, string> | null;
  /** Request body (POST/PUT/PATCH/OPTIONS/DELETE only). */
  body?: string | null;
  /**
   * Expected-status spec (grammar documented in packages/db/src/http-status.ts).
   * null/undefined = "2xx" (success 200–299, ≥400 down).
   */
  expectedStatus?: string | null;
  /**
   * Structured response assertions (json_path/header/body_regex/body_size),
   * evaluated after the status assertion on the final response. The first
   * failing assertion produces the check error reason.
   */
  assertions?: readonly HttpAssertion[] | null;
}

/**
 * HTTP check semantics:
 *
 * - Status assertion: the response status must match the expected-status spec
 *   ("2xx" by default). A mismatch fails with a reason like
 *   `expected 2xx, got 500`. The spec is parsed BEFORE the request so an
 *   invalid spec fails fast with a descriptive error (the API validates the
 *   same grammar, this is the defensive path for hand-edited rows).
 * - Redirects: redirects are FOLLOWED (fetch `redirect: "follow"`). The status
 *   assertion runs on the FINAL response only — intermediate 3xx hops are not
 *   asserted, so a 302 → 200 chain counts as up. A redirect chain that lands
 *   on a non-matching status (e.g. 302 → 500) fails with the final status.
 * - Keyword assertion (optional, runs AFTER the status assertion): matching
 *   is CASE-SENSITIVE by design. Case-sensitive `includes` is predictable for
 *   HTML/XML/JSON assertions ("200 OK", "OutOfStock" vs "outofstock"); Uptime
 *   Kuma's classic keyword check behaves the same way. An inverted match
 *   ("must NOT contain") flips the result. The response is only searched when
 *   it is text-ish (text/*, JSON, XML, HTML, JavaScript); a binary
 *   content-type (image, octet-stream, ...) makes the check fail with a
 *   descriptive reason instead of a meaningless byte-level match.
 * - Structured response assertions (optional, run after the keyword assertion):
 *   json_path / header / body_regex / body_size, evaluated in listed order on
 *   the FINAL response after redirects. The first failure is returned with a
 *   human-readable reason (e.g. `assertion 2 (json_path $.status): ...`).
 *   The response body is read lazily and at most once; header-only assertions
 *   never read the body. See checks/http-assertions.ts for limits.
 * - Content-Type defaulting: when a body is set and the user did not supply a
 *   `content-type` header (case-insensitive), the body is sent as
 *   `application/json` when it parses as JSON, otherwise as `text/plain`
 *   (charset=utf-8). An explicit content-type header always wins.
 */
export async function runHttpCheck(
  target: string,
  timeoutMs: number,
  options: HttpCheckOptions = {},
): Promise<CheckOutcome> {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Parse first: an invalid spec must fail the check without any I/O.
    const expected = parseExpectedStatus(options.expectedStatus ?? null);
    if (!expected.ok) {
      return {
        ok: false,
        responseTimeMs: Math.round(performance.now() - started),
        error: expected.error,
      };
    }

    const method = (options.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (typeof value === "string") headers[name] = value;
    }
    const body = options.body ?? null;
    if (body != null && method !== "GET" && method !== "HEAD") {
      if (!Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) {
        const isJson = isJsonBody(body);
        headers["content-type"] = isJson ? "application/json" : "text/plain; charset=utf-8";
      }
    }

    const res = await fetch(target, {
      method,
      headers,
      body: body != null && method !== "GET" && method !== "HEAD" ? body : undefined,
      signal: controller.signal,
      redirect: "follow",
    });
    const responseTimeMs = Math.round(performance.now() - started);
    if (!expected.matcher.matches(res.status)) {
      return {
        ok: false,
        responseTimeMs,
        error: `expected ${expected.matcher.spec}, got ${res.status}`,
      };
    }
    // Lazy shared body reader: keyword and structured assertions can both
    // inspect the body, and fetch responses can only be consumed once.
    let bytesPromise: Promise<Uint8Array> | null = null;
    let textPromise: Promise<string> | null = null;
    const loadBodyBytes = () =>
      (bytesPromise ??= res.arrayBuffer().then((buffer) => new Uint8Array(buffer)));
    const loadBodyText = () =>
      (textPromise ??= loadBodyBytes().then((bytes) => new TextDecoder().decode(bytes)));

    if (options.keyword) {
      const keywordOutcome = await evaluateKeyword(res, options.keyword, responseTimeMs, loadBodyText);
      if (!keywordOutcome.ok) return keywordOutcome;
    }
    if (options.assertions && options.assertions.length > 0) {
      const assertionError = await evaluateHttpAssertions(options.assertions, {
        headers: res.headers,
        bodyBytes: loadBodyBytes,
      });
      if (assertionError) {
        return { ok: false, responseTimeMs, error: assertionError };
      }
    }
    return { ok: true, responseTimeMs, error: null };
  } catch (err) {
    return {
      ok: false,
      responseTimeMs: Math.round(performance.now() - started),
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** JSON-looking body detection for the content-type default (see top comment). */
function isJsonBody(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

const TEXTUAL_CONTENT_TYPES =
  /^(text\/[\w.+-]+|application\/(json|xml|javascript|xhtml\+xml|rss\+xml|atom\+xml)(\s*;|$)|[\w.+-]+\/[\w.+-]+\+xml)/i;

async function evaluateKeyword(
  res: Response,
  keyword: KeywordOptions,
  responseTimeMs: number,
  readBodyText: () => Promise<string>,
): Promise<CheckOutcome> {
  const contentType = res.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  if (contentType && !TEXTUAL_CONTENT_TYPES.test(contentType)) {
    return {
      ok: false,
      responseTimeMs,
      error: `keyword check requires a text response, got content-type "${contentType}"`,
    };
  }

  const quoted = keyword.keyword.length > 100 ? `${keyword.keyword.slice(0, 100)}…` : keyword.keyword;
  const body = await readBodyText();
  // Case-sensitive containment, see the function-level comment.
  const found = body.includes(keyword.keyword);
  if (keyword.invert) {
    if (found) {
      return {
        ok: false,
        responseTimeMs,
        error: `keyword "${quoted}" found in response body but invert match is enabled`,
      };
    }
    return { ok: true, responseTimeMs, error: null };
  }
  if (!found) {
    return {
      ok: false,
      responseTimeMs,
      error: `keyword "${quoted}" not found in response body`,
    };
  }
  return { ok: true, responseTimeMs, error: null };
}
