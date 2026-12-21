/**
 * Browser-facing security helpers for the dashboard: security response
 * headers/CSP, CSRF checks for state-changing proxy routes, and client-IP
 * forwarding to the API behind a reverse proxy.
 */
export const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
export const PERMISSIONS_POLICY =
  "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()";
export const REFERRER_POLICY = "strict-origin-when-cross-origin";

export interface HeaderReader {
  get(name: string): string | null;
}

export interface SecuritySettings {
  trustProxy: boolean;
  trustProxyHops: number;
  hstsMaxAgeSeconds: number;
  hstsIncludeSubDomains: boolean;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function parseIntInRange(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function securitySettings(env: Record<string, string | undefined> = process.env): SecuritySettings {
  return {
    trustProxy: parseBool(env.TRUST_PROXY, true),
    trustProxyHops: parseIntInRange(env.TRUST_PROXY_HOPS, 1, 1, 10),
    hstsMaxAgeSeconds: parseIntInRange(env.HSTS_MAX_AGE_SECONDS, 15_552_000, 0, 63_072_000),
    hstsIncludeSubDomains: parseBool(env.HSTS_INCLUDE_SUBDOMAINS, true),
  };
}

function firstHeader(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first || null;
}

/**
 * Picks the client IP from forwarded headers (right-to-left up to
 * TRUST_PROXY_HOPS so an attacker-supplied left-hand XFF entry is ignored).
 * Returns null when no proxy headers exist; non-browser clients then appear
 * as the next hop's socket address.
 */
export function resolveForwardedClientIp(
  headers: HeaderReader,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const settings = securitySettings(env);
  if (!settings.trustProxy) return null;
  const entries = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (entries.length > 0) {
    const index = Math.max(0, entries.length - settings.trustProxyHops);
    return entries[index]!.slice(0, 100);
  }
  const realIp = headers.get("x-real-ip")?.trim();
  return realIp ? realIp.slice(0, 100) : null;
}

export function isHttpsRequest(input: {
  url: string;
  forwardedProto: string | null;
  trustProxy: boolean;
}): boolean {
  if (input.url.toLowerCase().startsWith("https://")) return true;
  if (!input.trustProxy) return false;
  return firstHeader(input.forwardedProto)?.toLowerCase() === "https";
}

/** Dashboard CSP: Next.js hydration scripts and Tailwind/Radix inline styles need unsafe-inline. */
export function buildCsp(options: { isDev?: boolean } = {}): string {
  const isDev = options.isDev ?? process.env.NODE_ENV !== "production";
  const scriptSrc = `'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`;
  const connectSrc = `'self'${isDev ? " ws: wss:" : ""}`;
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "manifest-src 'self'",
    "worker-src 'self' blob:",
  ].join("; ");
}

export function buildSecurityHeaders(options: {
  isHttps: boolean;
  csp: string;
  hstsMaxAgeSeconds: number;
  hstsIncludeSubDomains: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": REFERRER_POLICY,
    "Permissions-Policy": PERMISSIONS_POLICY,
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": options.csp,
  };
  const maxAge = Math.floor(options.hstsMaxAgeSeconds);
  if (options.isHttps && Number.isFinite(maxAge) && maxAge > 0) {
    headers["Strict-Transport-Security"] =
      `max-age=${maxAge}${options.hstsIncludeSubDomains ? "; includeSubDomains" : ""}`;
  }
  return headers;
}

export type CsrfCheckResult =
  | { ok: true }
  | { ok: false; reason: "origin_mismatch" | "invalid_origin" | "cross_site" };

function expectedOrigin(headers: HeaderReader, url: string): string | null {
  let urlHost: string | null = null;
  let urlProto: string | null = null;
  try {
    const parsed = new URL(url);
    urlHost = parsed.host;
    urlProto = parsed.protocol.replace(":", "");
  } catch {
    // ignore unparseable request URL
  }
  const host = firstHeader(headers.get("x-forwarded-host")) ?? headers.get("host")?.trim() ?? urlHost;
  if (!host) return null;
  const proto = firstHeader(headers.get("x-forwarded-proto")) ?? urlProto;
  if (!proto) return null;
  return `${proto.toLowerCase()}://${host.toLowerCase()}`;
}

/**
 * CSRF defense-in-depth for state-changing dashboard proxy routes.
 * SameSite=Lax cookies already stop cross-site cookie attachment; this also
 * rejects mismatched Origin and Sec-Fetch-Site values. Non-browser clients
 * without either header (curl, server-to-server) are allowed because they
 * cannot be tricked into sending a victim's ambient cookies.
 */
export function checkCsrf(request: {
  method: string;
  url?: string;
  headers: HeaderReader;
}): CsrfCheckResult {
  if (!UNSAFE_METHODS.has(request.method.toUpperCase())) return { ok: true };
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin") {
    return { ok: false, reason: "cross_site" };
  }
  const originHeader = request.headers.get("origin");
  if (originHeader !== null) {
    if (!originHeader || originHeader.trim().toLowerCase() === "null") {
      return { ok: false, reason: "invalid_origin" };
    }
    let origin: string;
    try {
      const parsed = new URL(originHeader);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { ok: false, reason: "invalid_origin" };
      }
      origin = parsed.origin.toLowerCase();
    } catch {
      return { ok: false, reason: "invalid_origin" };
    }
    const expected = expectedOrigin(request.headers, request.url ?? "");
    if (!expected || origin !== expected) {
      return { ok: false, reason: "origin_mismatch" };
    }
  }
  return { ok: true };
}
