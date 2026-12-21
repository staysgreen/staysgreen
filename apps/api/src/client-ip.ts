/**
 * Client IP extraction and HTTPS detection behind a reverse proxy.
 *
 * `TRUST_PROXY` (default true, matching the historical behavior) enables
 * forwarded headers; `TRUST_PROXY_HOPS` says how many proxy hops to walk from
 * the right of X-Forwarded-For (default 1: the right-most entry appended by
 * the nearest trusted proxy). Proxies should append/overwrite X-Forwarded-For
 * (nginx `$proxy_add_x_forwarded_for`, Caddy default); an attacker-supplied
 * left-hand entry is ignored because we select from the right.
 *
 * Set `TRUST_PROXY=false` when the API is exposed directly to clients so
 * X-Forwarded-* headers cannot be spoofed.
 */
export interface ClientIpInput {
  forwardedFor?: string | null;
  realIp?: string | null;
  remoteAddress?: string | null;
  trustProxy: boolean;
  hops?: number;
}

function cleanIp(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 100);
}

export function resolveClientIp(input: ClientIpInput): string {
  if (input.trustProxy) {
    const forwarded = (input.forwardedFor ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (forwarded.length > 0) {
      const hops = Math.max(1, Math.floor(input.hops ?? 1));
      const index = Math.max(0, forwarded.length - hops);
      return cleanIp(forwarded[index]) ?? "unknown";
    }
    const realIp = cleanIp(input.realIp);
    if (realIp) return realIp;
  }
  return cleanIp(input.remoteAddress) ?? "unknown";
}

export interface HttpsInput {
  url: string;
  forwardedProto?: string | null;
  trustProxy: boolean;
}

export function isHttpsRequest(input: HttpsInput): boolean {
  if (input.url.toLowerCase().startsWith("https://")) return true;
  if (!input.trustProxy) return false;
  const proto = input.forwardedProto?.split(",")[0]?.trim().toLowerCase();
  return proto === "https";
}
