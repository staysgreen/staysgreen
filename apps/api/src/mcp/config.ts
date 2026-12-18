/**
 * MCP deployment configuration (pure env parsing — unit-testable).
 *
 * MCP is opt-in: with MCP_ENABLED unset/false every MCP/OAuth route 404s and
 * the dashboard hides the feature. When enabled, MCP_PUBLIC_URL is required
 * because it is the canonical RFC 8707 resource/audience for OAuth tokens and
 * the URL advertised in OAuth Protected Resource Metadata.
 */
export interface McpConfig {
  enabled: boolean;
  /** Canonical public URL of the MCP endpoint (e.g. https://api.example.com/mcp). */
  publicUrl: string | null;
  /** Allowed browser Origin values (scheme://host[:port]); non-browser clients omit Origin. */
  allowedOrigins: string[];
  rateLimitPerMinute: number;
  maxConcurrency: number;
  accessTokenTtlSeconds: number;
  refreshTokenTtlDays: number;
  dcrEnabled: boolean;
  cimdEnabled: boolean;
  logRetentionDays: number;
}

function parseBool(value: string | undefined, fallback = false): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parseIntInRange(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

/** Canonicalizes an MCP endpoint URL: http(s), no hash, no trailing slash; bare origins get /mcp. */
export function canonicalMcpUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    url.search = "";
    url.username = "";
    url.password = "";
    if (url.pathname === "/" || url.pathname === "") url.pathname = "/mcp";
    else url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeOrigin(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function loadMcpConfig(
  source: Record<string, string | undefined>,
  defaults: { dashboardUrl: string },
): McpConfig {
  const enabled = parseBool(source.MCP_ENABLED, false);
  let publicUrl: string | null = null;
  if (enabled) {
    const raw = source.MCP_PUBLIC_URL;
    if (!raw) {
      throw new Error("MCP_PUBLIC_URL is required when MCP_ENABLED=true (e.g. https://api.example.com/mcp)");
    }
    publicUrl = canonicalMcpUrl(raw);
    if (!publicUrl) {
      throw new Error(`Invalid MCP_PUBLIC_URL: ${raw}. Expected an absolute http(s) URL.`);
    }
  }

  const dashboardOrigin = normalizeOrigin(defaults.dashboardUrl);
  const allowedOrigins = new Set<string>();
  if (dashboardOrigin) allowedOrigins.add(dashboardOrigin);
  for (const entry of (source.MCP_ALLOWED_ORIGINS ?? "").split(",")) {
    const origin = normalizeOrigin(entry);
    if (origin) allowedOrigins.add(origin);
  }

  return {
    enabled,
    publicUrl,
    allowedOrigins: [...allowedOrigins],
    rateLimitPerMinute: parseIntInRange(source.MCP_RATE_LIMIT_PER_MINUTE, 120, 1, 100_000),
    maxConcurrency: parseIntInRange(source.MCP_MAX_CONCURRENCY, 8, 1, 1000),
    accessTokenTtlSeconds: parseIntInRange(source.MCP_ACCESS_TOKEN_TTL_SECONDS, 3600, 60, 86_400),
    refreshTokenTtlDays: parseIntInRange(source.MCP_REFRESH_TOKEN_TTL_DAYS, 30, 1, 365),
    dcrEnabled: parseBool(source.MCP_DCR_ENABLED, true),
    cimdEnabled: parseBool(source.MCP_CIMD_ENABLED, true),
    logRetentionDays: parseIntInRange(source.MCP_LOG_RETENTION_DAYS, 90, 0, 3650),
  };
}
