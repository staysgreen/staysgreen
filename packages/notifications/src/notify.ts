/**
 * Outbound webhook delivery with a timeout and a single delayed retry.
 * All three notification channels (generic webhook, Slack, Telegram) share
 * `postJson`/`deliverWithRetry` — fire-and-forget semantics, never throws.
 */
export interface DeliveryOptions {
  timeoutMs?: number;
  /** Delay before the one retry attempt after a failure. Default 5000. */
  retryDelayMs?: number;
  /** Injectable sleep (tests). */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Extra headers merged into every attempt (content-type stays JSON).
   * Used e.g. by the HMAC-signed generic webhook channel.
   */
  headers?: Record<string, string>;
}

/** Incident lifecycle events shared by every notification channel. */
export type IncidentEvent = "opened" | "resolved";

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
}

/** Default retry delay between the first failed attempt and the retry. */
export const DEFAULT_RETRY_DELAY_MS = 5000;

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Single POST attempt with timeout; resolves false on any failure. */
export async function postJson(
  url: string,
  payload: Record<string, unknown>,
  timeoutMs = 5000,
  headers: Record<string, string> = {},
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Delivers a JSON payload with at most one retry: a failed attempt is retried
 * once after `retryDelayMs` (default 5s). Returns true only if some attempt
 * got a 2xx.
 */
export async function deliverWithRetry(
  url: string,
  payload: Record<string, unknown>,
  options: DeliveryOptions = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const sleep = options.sleep ?? sleepMs;
  const headers = options.headers ?? {};
  if (await postJson(url, payload, timeoutMs, headers)) return true;
  await sleep(retryDelayMs);
  return postJson(url, payload, timeoutMs, headers);
}

/** Fire-and-forget generic webhook notification (one delayed retry on failure). */
export async function notifyWebhook(
  url: string,
  payload: Record<string, unknown>,
  options: DeliveryOptions = {},
): Promise<boolean> {
  return deliverWithRetry(url, payload, options);
}
