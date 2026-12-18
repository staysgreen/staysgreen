/**
 * MCP bearer credentials, PKCE and OAuth client validation helpers.
 *
 * All secrets are random 256-bit values; only SHA-256 hashes are persisted.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import type { McpClient, McpToken } from "@staysgreen/db";
import type { Repos } from "../repositories";
import type { McpConfig } from "./config";
import type { McpCatalog } from "./scopes";

export const PAT_PREFIX = "sgmcp_";
const ACCESS_PREFIX = "sgmo_";
const REFRESH_PREFIX = "sgmr_";
const AUTH_CODE_PREFIX = "sgac_";
const CLIENT_PREFIX = "sgclient_";

export function hashSecret(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function generateOpaqueSecret(prefix: string): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export function tokenPrefixFor(token: string): string {
  // Never store enough characters to weaken the secret: display only the sentinel + 8 chars.
  const head = token.slice(0, Math.max(token.indexOf("_", 4) + 1, 8));
  return `${head}${token.slice(head.length, head.length + 8)}`.slice(0, 24);
}

export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: pkceChallenge(verifier) };
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  if (!/^[A-Za-z0-9\-_]{43,128}$/.test(challenge)) return false;
  const expected = Buffer.from(pkceChallenge(verifier));
  const actual = Buffer.from(challenge);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export interface IssuedToken {
  raw: string;
  row: McpToken;
}

/** Creates and persists a hashed MCP bearer token. */
export async function createStoredMcpToken(
  repos: Repos,
  values: {
    userId: string;
    workspaceId: string | null;
    name: string;
    kind: "pat" | "oauth_access" | "oauth_refresh";
    scopes: string[];
    expiresAt: Date | null;
    resource?: string | null;
    clientId?: string | null;
    familyId?: string | null;
    userAgent?: string | null;
  },
): Promise<IssuedToken> {
  const prefix =
    values.kind === "pat" ? PAT_PREFIX : values.kind === "oauth_access" ? ACCESS_PREFIX : REFRESH_PREFIX;
  const raw = generateOpaqueSecret(prefix);
  const row = await repos.createMcpToken({
    userId: values.userId,
    workspaceId: values.workspaceId,
    tokenHash: hashSecret(raw),
    tokenPrefix: tokenPrefixFor(raw),
    name: values.name,
    kind: values.kind,
    scopes: values.scopes,
    resource: values.resource ?? null,
    clientId: values.clientId ?? null,
    familyId: values.familyId ?? null,
    expiresAt: values.expiresAt,
    userAgent: values.userAgent ?? null,
  });
  return { raw, row };
}

export interface AuthenticatedToken {
  token: McpToken;
}

/** Validates an MCP bearer token (PAT or OAuth access token) against the DB and config. */
export async function authenticateMcpBearer(
  rawToken: string,
  repos: Repos,
  config: McpConfig,
): Promise<AuthenticatedToken | null> {
  if (!rawToken || rawToken.length > 4096) return null;
  const row = await repos.getMcpTokenByHash(hashSecret(rawToken));
  if (!row) return null;
  if (row.kind !== "pat" && row.kind !== "oauth_access") return null;
  if (row.revokedAt) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null;
  if (row.resource && config.publicUrl && row.resource !== config.publicUrl) return null;
  return { token: row };
}

// ---- OAuth metadata ----

export function issuerFor(config: McpConfig): string {
  if (!config.publicUrl) throw new Error("MCP_PUBLIC_URL is not configured");
  return new URL(config.publicUrl).origin;
}

export function protectedResourceMetadataUrl(config: McpConfig): string {
  return `${issuerFor(config)}/.well-known/oauth-protected-resource`;
}

export function buildProtectedResourceMetadata(config: McpConfig, scopes: string[]) {
  return {
    resource: config.publicUrl,
    authorization_servers: [issuerFor(config)],
    scopes_supported: scopes,
    bearer_methods_supported: ["header"],
    resource_name: "StaysGreen MCP",
    resource_documentation: `${issuerFor(config)}/docs/mcp`,
  };
}

export function buildAuthorizationServerMetadata(config: McpConfig, scopes: string[]) {
  const issuer = issuerFor(config);
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    ...(config.dcrEnabled ? { registration_endpoint: `${issuer}/oauth/register` } : {}),
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: scopes,
    authorization_response_iss_parameter_supported: true,
  };
}

/** RFC 6750 WWW-Authenticate challenge with RFC 9728 resource_metadata pointer. */
export function wwwAuthenticate(
  config: McpConfig,
  opts: { error?: string; description?: string; scope?: string } = {},
): string {
  const parts = [`resource_metadata="${protectedResourceMetadataUrl(config)}"`];
  if (opts.error) parts.push(`error="${opts.error}"`);
  if (opts.description) parts.push(`error_description="${opts.description.replaceAll('"', "'")}"`);
  if (opts.scope) parts.push(`scope="${opts.scope}"`);
  return `Bearer ${parts.join(", ")}`;
}

// ---- redirect URI / scope validation ----

/** Exact redirect URI safety: HTTPS or localhost/loopback HTTP; no fragments or credentials. */
export function isSafeRedirectUri(raw: string): boolean {
  if (!raw || raw.length > 2048) return false;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.hash) return false;
    if (url.protocol === "https:") return true;
    if (url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

export function parseScopeList(raw: unknown, catalog: McpCatalog): string[] | null {
  if (raw === undefined || raw === null || raw === "") {
    const readPreset = catalog.presets.find((p) => p.id === "read_only");
    return readPreset ? [...readPreset.scopes] : [];
  }
  if (typeof raw !== "string" || raw.length > 1000) return null;
  const requested = [...new Set(raw.split(/\s+/).filter(Boolean))];
  const known = new Set(catalog.scopes.map((s) => s.name));
  if (requested.some((s) => !known.has(s))) return null;
  return requested;
}

export function isValidAuthorizationCode(code: string): boolean {
  return /^[A-Za-z0-9\-_]{43,128}$/.test(code);
}

export function generateAuthCode(): string {
  return generateOpaqueSecret(AUTH_CODE_PREFIX);
}

export function generateClientId(): string {
  return `${CLIENT_PREFIX}${randomBytes(16).toString("hex")}`;
}

// ---- CIMD (Client ID Metadata Document) ----

export interface ResolvedClient {
  clientId: string;
  name: string;
  redirectUris: string[];
  metadataUrl?: string | null;
}

function isPrivateIp(address: string): boolean {
  const lower = address.toLowerCase();
  if (lower.includes(":")) {
    if (lower === "::" || lower === "::1") return true;
    if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (lower.startsWith("ff")) return true;
    const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return isPrivateIp(mapped[1]);
    return false;
  }
  const parts = lower.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

type LookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultLookup: LookupFn = async (hostname) => lookup(hostname, { all: true });

export function validateCimdClientMetadata(raw: unknown, url: string): ResolvedClient | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (obj.client_id !== url) return null;
  const redirectUris = Array.isArray(obj.redirect_uris)
    ? obj.redirect_uris.filter((u): u is string => typeof u === "string")
    : [];
  if (redirectUris.length === 0 || redirectUris.length > 10) return null;
  if (!redirectUris.every(isSafeRedirectUri)) return null;
  const name = typeof obj.client_name === "string" && obj.client_name.trim() ? obj.client_name.trim().slice(0, 100) : "MCP client";
  return { clientId: url, name, redirectUris, metadataUrl: url };
}

const cimdCache = new Map<string, { at: number; client: ResolvedClient }>();
const CIMD_TTL_MS = 5 * 60_000;
const CIMD_MAX_ENTRIES = 500;

/** SSRF-guarded Client ID Metadata Document fetch (HTTPS only, no private IPs, no redirects). */
export async function fetchCimdClient(
  url: string,
  deps: { lookupFn?: LookupFn; fetchFn?: typeof fetch; now?: number } = {},
): Promise<ResolvedClient | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash || url.length > 2048) {
    return null;
  }
  const now = deps.now ?? Date.now();
  const cached = cimdCache.get(url);
  if (cached && now - cached.at < CIMD_TTL_MS) return cached.client;

  const lookupFn = deps.lookupFn ?? defaultLookup;
  try {
    const hostname = parsed.hostname;
    if (hostname === "localhost" || hostname.endsWith(".localhost")) return null;
    const addresses = await lookupFn(hostname);
    if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) return null;
    const fetchFn = deps.fetchFn ?? fetch;
    const res = await fetchFn(url, {
      redirect: "error",
      signal: AbortSignal.timeout(3000),
      headers: { accept: "application/json", "user-agent": "staysgreen-mcp" },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) return null;
    const contentLength = Number(res.headers.get("content-length") ?? "0");
    if (contentLength > 100_000) return null;
    const text = await res.text();
    if (text.length > 100_000) return null;
    const client = validateCimdClientMetadata(JSON.parse(text), url);
    if (!client) return null;
    if (cimdCache.size >= CIMD_MAX_ENTRIES) {
      const oldest = cimdCache.keys().next().value;
      if (oldest) cimdCache.delete(oldest);
    }
    cimdCache.set(url, { at: now, client });
    return client;
  } catch {
    return null;
  }
}

/** Resolves an OAuth client by id: stored DCR client first, then optional CIMD URL. */
export async function resolveOAuthClient(
  clientId: string,
  repos: Repos,
  config: McpConfig,
  deps: { lookupFn?: LookupFn; fetchFn?: typeof fetch } = {},
): Promise<ResolvedClient | null> {
  if (!clientId || clientId.length > 2048) return null;
  const stored: McpClient | null = await repos.getMcpClient(clientId);
  if (stored) {
    return {
      clientId: stored.clientId,
      name: stored.name,
      redirectUris: stored.redirectUris,
      metadataUrl: stored.metadataUrl,
    };
  }
  if (config.cimdEnabled && clientId.startsWith("https://")) {
    return fetchCimdClient(clientId, deps);
  }
  return null;
}
