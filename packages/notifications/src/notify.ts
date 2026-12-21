/**
 * Outbound notification delivery core shared by every channel sender.
 *
 * `deliverWithRetry` (JSON) and `deliverTextWithRetry` (plain text) both use
 * the same bounded exponential-backoff retry loop:
 *
 * - Retryable failures: network/timeout errors, HTTP 5xx and HTTP 429.
 *   For 429, a `Retry-After` header (seconds or HTTP-date) is honored.
 * - Permanent failures: every other 4xx (400/401/403/404/…) is returned
 *   immediately without another attempt.
 * - Backoff: exponential (`base`, `2×base`, `4×base`, …) capped at
 *   `maxRetryDelayMs`, with 50–100% jitter so a burst of failing channels
 *   does not hammer receivers in lockstep.
 * - Bounds: `maxAttempts` and `maxTotalMs` cap attempts and total wall time
 *   (including per-attempt timeouts and waits). `timeoutMs` caps each fetch.
 *
 * All entry points resolve boolean (fire-and-forget semantics — never throws).
 * `deliverWithRetryDetailed` (and the optional `onResult` observer) reports
 * the final status, attempt count, sanitized error excerpt and duration for
 * delivery-log recording without changing delivery behavior.
 */
import { sanitizeDeliveryError } from "./sanitize";

export interface DeliveryOptions {
  /** Per-attempt timeout. Default 5000 ms. */
  timeoutMs?: number;
  /** Base retry delay (first backoff). Default 1000 ms. */
  retryDelayMs?: number;
  /** Maximum delay for a single backoff/Retry-After wait. Default 30000 ms. */
  maxRetryDelayMs?: number;
  /** Maximum total attempts including the initial one. Default 4. */
  maxAttempts?: number;
  /** Overall budget for attempts + waits. Default 30000 ms. */
  maxTotalMs?: number;
  /** Injectable sleep (tests). */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable jitter source in [0, 1]. Default Math.random. */
  random?: () => number;
  /** Injectable clock (tests). Default Date.now. */
  now?: () => number;
  /**
   * Extra headers merged into every attempt (content-type stays JSON unless
   * overridden). Used e.g. by the HMAC-signed generic webhook channel.
   */
  headers?: Record<string, string>;
  /**
   * Observer invoked once with the final delivery report (after the retry, if
   * any). Exceptions thrown by the observer are swallowed.
   */
  onResult?: (report: DeliveryAttemptReport) => void;
}

/** Final outcome of one logical delivery (including any retries). */
export interface DeliveryAttemptReport {
  ok: boolean;
  /** HTTP status code of the final attempt; null for network/timeout errors. */
  httpStatus: number | null;
  /** Sanitized error excerpt; null on success. */
  error: string | null;
  /** Number of attempts made (1..maxAttempts; 0 if the time budget was already spent). */
  attempts: number;
  /** Total wall-clock duration of all attempts (including retry waits). */
  durationMs: number;
}

/** Incident lifecycle events shared by every notification channel. */
export type IncidentEvent = "opened" | "resolved" | "reminder";

/**
 * Reminder/escalation metadata attached to reminder notifications. `escalated`
 * is true when the monitor's escalation channel is being notified WITH this
 * reminder (defined as reminder number 1).
 */
export interface ReminderInfo {
  /** 1-based reminder number (matches incidents.reminders_sent). */
  number: number;
  /** Configured max reminders for the monitor. */
  max: number;
  /** Configured reminder interval in minutes. */
  intervalMinutes: number;
  escalated?: boolean;
}

/** Minimal monitor info passed to notification formatters/senders. */
export interface MonitorInfo {
  id: string;
  name: string;
  target: string;
  type: string;
}

/** Outcome fields relevant to notifications. */
export interface NotifyOutcome {
  responseTimeMs: number | null;
  error: string | null;
  /**
   * Incident kind; omitted for availability incidents (backwards-compatible
   * payloads). "performance" is set for degraded/response-time incidents.
   */
  kind?: "availability" | "performance";
}

/** Per-attempt timeout default. */
export const DEFAULT_TIMEOUT_MS = 5000;
/** Base delay before the first retry (subsequent retries double it). */
export const DEFAULT_RETRY_DELAY_MS = 1000;
/** Cap for a single backoff delay. */
export const DEFAULT_MAX_RETRY_DELAY_MS = 30_000;
/** Total attempts including the first. */
export const DEFAULT_MAX_ATTEMPTS = 4;
/** Overall wall-clock budget for a delivery (attempts + waits). */
export const DEFAULT_MAX_TOTAL_MS = 30_000;

/** Pure: both openings and reminders are "down" (alerting) events. */
export function isDownEvent(event: IncidentEvent): boolean {
  return event === "opened" || event === "reminder";
}

/** Pure: concise human label for reminder metadata. */
export function reminderSummary(reminder: ReminderInfo): string {
  const escalated = reminder.escalated ? " · escalated" : "";
  return `Reminder ${reminder.number} of ${reminder.max}${escalated}`;
}

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Clamp a jitter source output to [0, 1]. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

/**
 * Pure: exponential backoff with jitter for retry number `retry` (1-based).
 * Delay = min(maxDelayMs, base * 2^(retry-1)) × (0.5 + 0.5×random).
 */
export function computeBackoffDelay(
  retry: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random: () => number = Math.random,
): number {
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, retry - 1));
  const jitter = 0.5 + 0.5 * clamp01(random());
  return Math.max(0, Math.round(exponential * jitter));
}

/**
 * Parses an HTTP Retry-After header (delta-seconds or HTTP-date) into ms.
 * Returns null when absent/invalid. Past dates clamp to 0.
 */
export function parseRetryAfterMs(value: string | null | undefined, nowMs: number = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isNaN(dateMs)) return null;
  return Math.max(0, dateMs - nowMs);
}

/** Status codes that warrant another attempt. */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

interface AttemptResult {
  ok: boolean;
  retryable: boolean;
  retryAfterMs: number | null;
  httpStatus: number | null;
  error: string | null;
}

async function attemptFetch(
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
  timeoutMs: number,
  now: () => number,
): Promise<AttemptResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (res.ok) {
      // Free the underlying connection if the receiver sent a body we ignore.
      void res.body?.cancel().catch(() => undefined);
      return { ok: true, retryable: false, retryAfterMs: null, httpStatus: res.status, error: null };
    }
    const retryAfterMs =
      res.status === 429 ? parseRetryAfterMs(res.headers.get("retry-after"), now()) : null;
    void res.body?.cancel().catch(() => undefined);
    return {
      ok: false,
      retryable: isRetryableStatus(res.status),
      retryAfterMs,
      httpStatus: res.status,
      error: `HTTP ${res.status}`,
    };
  } catch (err) {
    // Network errors (DNS, connection refused, reset) and timeouts are transient.
    const aborted = err instanceof Error && err.name === "AbortError";
    const raw = aborted
      ? "request timed out"
      : err instanceof Error
        ? err.message
        : String(err);
    return {
      ok: false,
      retryable: true,
      retryAfterMs: null,
      httpStatus: null,
      error: sanitizeDeliveryError(raw) ?? "delivery failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Single JSON POST attempt with timeout; resolves false on any failure. */
export async function postJson(
  url: string,
  payload: Record<string, unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  headers: Record<string, string> = {},
): Promise<boolean> {
  const result = await attemptFetch(
    url,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(payload),
    },
    timeoutMs,
    Date.now,
  );
  return result.ok;
}

interface RawRequest {
  method?: string;
  headers?: Record<string, string>;
  body: string;
}

async function deliverRequestDetailed(
  url: string,
  request: RawRequest,
  options: DeliveryOptions = {},
): Promise<DeliveryAttemptReport> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const baseDelayMs = Math.max(0, options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS);
  const maxDelayMs = Math.max(0, options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS);
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
  const maxTotalMs = Math.max(0, options.maxTotalMs ?? DEFAULT_MAX_TOTAL_MS);
  const sleep = options.sleep ?? sleepMs;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const headers = { ...request.headers, ...(options.headers ?? {}) };
  const init = {
    method: request.method ?? "POST",
    headers,
    body: request.body,
  };

  const startedAt = now();
  let attempts = 0;
  let last: AttemptResult | null = null;
  const finalize = (ok: boolean): DeliveryAttemptReport => {
    const report: DeliveryAttemptReport = {
      ok,
      httpStatus: last?.httpStatus ?? null,
      error: ok ? null : (last?.error ?? "delivery failed"),
      attempts,
      durationMs: Math.max(0, now() - startedAt),
    };
    try {
      options.onResult?.(report);
    } catch {
      // observer failures must never turn a successful send into a failure
    }
    return report;
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const elapsed = now() - startedAt;
    const remaining = maxTotalMs - elapsed;
    if (remaining <= 0) return finalize(false);
    const attemptTimeout = Math.max(1, Math.min(timeoutMs, remaining));
    attempts = attempt;
    const result = await attemptFetch(url, init, attemptTimeout, now);
    last = result;
    if (result.ok) return finalize(true);
    if (!result.retryable || attempt >= maxAttempts) return finalize(false);

    // Honor Retry-After on 429 (clamped to maxRetryDelayMs so a misbehaving
    // receiver cannot stall the worker); otherwise exponential backoff+jitter.
    const backoff = computeBackoffDelay(attempt, baseDelayMs, maxDelayMs, random);
    const requested = result.retryAfterMs ?? backoff;
    const delay = Math.min(requested, maxDelayMs);
    const elapsedAfter = now() - startedAt;
    if (elapsedAfter + delay >= maxTotalMs) return finalize(false);
    if (delay > 0) await sleep(delay);
    if (now() - startedAt >= maxTotalMs) return finalize(false);
  }
  return finalize(false);
}

/**
 * Bounded retry loop for an arbitrary POST body. Exposed for the text-body
 * ntfy sender; JSON senders use `deliverWithRetry`.
 */
export async function deliverRequestWithRetry(
  url: string,
  request: RawRequest,
  options: DeliveryOptions = {},
): Promise<boolean> {
  return (await deliverRequestDetailed(url, request, options)).ok;
}

/** Returns the final delivery report (status, error excerpt, attempts, duration). */
export async function deliverWithRetryDetailed(
  url: string,
  payload: Record<string, unknown>,
  options: DeliveryOptions = {},
): Promise<DeliveryAttemptReport> {
  return deliverRequestDetailed(
    url,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    },
    options,
  );
}

/**
 * Delivers a JSON payload with exponential backoff + jitter (bounded by
 * `maxAttempts` / `maxTotalMs`). Returns true only if some attempt got 2xx.
 */
export async function deliverWithRetry(
  url: string,
  payload: Record<string, unknown>,
  options: DeliveryOptions = {},
): Promise<boolean> {
  return (await deliverWithRetryDetailed(url, payload, options)).ok;
}

/**
 * Delivers a plain-text body (used by ntfy, which posts a text message to
 * `{server}/{topic}`) with the same retry policy as JSON deliveries.
 */
export async function deliverTextWithRetry(
  url: string,
  body: string,
  options: DeliveryOptions = {},
): Promise<boolean> {
  return (
    await deliverRequestDetailed(
      url,
      {
        method: "POST",
        headers: { "content-type": "text/plain; charset=utf-8" },
        body,
      },
      options,
    )
  ).ok;
}
