/**
 * Sanitization helpers for notification-delivery diagnostics.
 *
 * Webhook URLs (Slack, Discord, generic) and Telegram bot URLs embed secrets
 * directly in the path; check errors can echo URLs with query tokens or
 * credentials. Delivery rows are shown in the dashboard and stored for
 * manual retry, so error excerpts and payload snapshots must never retain
 * tokens, passwords or secret query values.
 */

export const MAX_DELIVERY_ERROR_LENGTH = 500;
export const MAX_DELIVERY_TEXT_LENGTH = 500;
export const MAX_DELIVERY_TARGET_LENGTH = 2000;

const SENSITIVE_KEY = /(token|secret|passw|pwd|api[_-]?key|apikey|auth|signature|sig|credential|session|jwt|bearer|access[_-]?key|private[_-]?key|webhook)/i;
const SECRET_LIKE_VALUE = /^[A-Za-z0-9._~+/=-]{24,}$/;

export function truncateDeliveryText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  if (maxLength <= 1) return value.slice(0, Math.max(0, maxLength));
  return `${value.slice(0, maxLength - 1)}…`;
}

function isSecretLikeValue(value: string): boolean {
  if (!SECRET_LIKE_VALUE.test(value)) return false;
  // Require at least one digit and one letter so ordinary long words survive.
  return /[0-9]/.test(value) && /[A-Za-z]/.test(value);
}

/**
 * Redacts credentials, known webhook/bot path tokens and sensitive or
 * token-like query values from a single URL, preserving the host and path
 * shape enough to stay useful in error messages.
 */
export function redactDeliveryUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return redactStandaloneTokens(rawUrl);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return redactStandaloneTokens(rawUrl);
  }

  let pathname = url.pathname;
  if (url.hostname === "hooks.slack.com" && pathname.startsWith("/services/")) {
    pathname = "/services/[redacted]";
  } else if (
    /(^|\.)discord(app)?\.com$/.test(url.hostname) &&
    pathname.startsWith("/api/webhooks/")
  ) {
    pathname = "/api/webhooks/[redacted]";
  } else if (url.hostname === "api.telegram.org" && pathname.startsWith("/bot")) {
    const rest = pathname.split("/").slice(1); // ["bot<token>", "sendMessage", ...]
    rest[0] = "bot[redacted]";
    pathname = `/${rest.join("/")}`;
  }

  const params: string[] = [];
  for (const [key, value] of url.searchParams.entries()) {
    const redact = SENSITIVE_KEY.test(key) || isSecretLikeValue(value);
    params.push(`${encodeURIComponent(key)}=${redact ? "[redacted]" : encodeURIComponent(value)}`);
  }

  const credentials = url.username || url.password ? "[redacted]@" : "";
  const query = params.length > 0 ? `?${params.join("&")}` : "";
  const hash = url.hash ? "#[redacted]" : "";
  return `${url.protocol}//${credentials}${url.host}${pathname}${query}${hash}`;
}

/** Redacts standalone bot-token / bearer-token / webhook URL shapes in free text. */
function redactStandaloneTokens(value: string): string {
  return value
    .replace(/https?:\/\/[^\s"'<>]+/gi, (token) => {
      const trailing = /[),.;:!?]+$/.exec(token)?.[0] ?? "";
      const raw = trailing ? token.slice(0, -trailing.length) : token;
      return `${redactDeliveryUrl(raw)}${trailing}`;
    })
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b\d{5,}:[A-Za-z0-9_-]{15,}\b/g, "[redacted-token]")
    .replace(/\b(?:ghp|gho|ghu|ghs|github_pat|xox[baprs]|sk)_[A-Za-z0-9_-]{10,}\b/g, "[redacted-token]");
}

/**
 * Sanitizes free-form delivery error text: strips control characters,
 * redacts URLs/tokens/credentials and bounds the excerpt. Never returns
 * secrets; returns null for empty input.
 */
export function sanitizeDeliveryError(
  message: string | null | undefined,
  maxLength = MAX_DELIVERY_ERROR_LENGTH,
): string | null {
  if (message === null || message === undefined) return null;
  let text = String(message).replace(/[\u0000-\u001f\u007f]+/g, " ");
  text = redactStandaloneTokens(text);
  // Catch non-URL key=value / key: value pairs containing secrets.
  text = text.replace(
    /\b([A-Za-z0-9_-]*(?:token|secret|password|passwd|api[_-]?key|apikey|signature|auth)[A-Za-z0-9_-]*)\s*([=:])\s*("[^"]*"|'[^']*'|[^\s,;&]+)/gi,
    "$1$2[redacted]",
  );
  text = text.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return truncateDeliveryText(text, maxLength);
}

/**
 * Sanitizes a single payload string field (monitor target, name, link, error)
 * before it is persisted as a retryable snapshot. Null/undefined stays null.
 */
export function sanitizeDeliveryText(
  value: string | null | undefined,
  maxLength = MAX_DELIVERY_TEXT_LENGTH,
): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = sanitizeDeliveryError(value, maxLength);
  return cleaned ?? "";
}
