/**
 * MCP bearer credentials, PKCE and OAuth client validation helpers.
 *
 * All secrets are random 256-bit values; only SHA-256 hashes are persisted.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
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
  if (raw === undefined || raw === null) {
    const readPreset = catalog.presets.find((p) => p.id === "read_only");
    return readPreset ? [...readPreset.scopes] : [];
  }
  if (typeof raw !== "string" || raw.length > 1000) return null;
  const requested = [...new Set(raw.split(/\s+/).filter(Boolean))];
  if (requested.length === 0) {
    const readPreset = catalog.presets.find((p) => p.id === "read_only");
    return readPreset ? [...readPreset.scopes] : [];
  }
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
    const mappedIndex = lower.indexOf("::ffff:");
    if (mappedIndex !== -1) {
      const rest = lower.slice(mappedIndex + "::ffff:".length);
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(rest)) return isPrivateIp(rest);
      const hex = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hex) {
        const hi = parseInt(hex[1]!, 16);
        const lo = parseInt(hex[2]!, 16);
        return isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
      }
      return true;
    }
    if (/^fe[89ab]/.test(lower) || /^fe[c-f]/.test(lower) || /^f[cd]/.test(lower) || /^ff/.test(lower)) {
      return true;
    }
    if (lower.startsWith("2001:0:") || lower.startsWith("2002:") || lower.startsWith("64:ff9b:")) {
      return true;
    }
    return false;
  }
  const parts = lower.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && parts[2] === 0) return true;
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

const CIMD_MAX_BYTES = 100_000;

async function readBoundedText(res: Response, maxBytes: number): Promise<string | null> {
  const contentLength = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) return null;
  if (!res.body) {
    const text = await res.text();
    return new TextEncoder().encode(text).byteLength > maxBytes ? null : text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

interface CimdHttpGetResult {
  status: number;
  contentType: string;
  text: string | null;
}

/**
 * HTTPS GET pinned to the already-validated lookup addresses. Avoids a
 * check-then-fetch DNS-rebinding window (unlike calling global fetch after a
 * separate DNS check). Does not follow redirects (returns status for caller).
 */
function httpsGetPinned(
  url: URL,
  addresses: Array<{ address: string; family: number }>,
  maxBytes: number,
  timeoutMs = 3000,
): Promise<CimdHttpGetResult | null> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: CimdHttpGetResult | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    const lookupPinned = (hostname: string, options: unknown, callback?: (err: Error | null, address?: unknown, family?: number) => void) => {
      const cb = typeof options === "function" ? (options as typeof callback) : callback;
      const opts = typeof options === "function" ? {} : (options as { all?: boolean } | undefined);
      if (!cb) return;
      if (opts?.all) {
        cb(null, addresses.map((a) => ({ address: a.address, family: a.family })));
      } else {
        cb(null, addresses[0]!.address, addresses[0]!.family);
      }
    };
    const req = httpsRequest(
      url,
      {
        method: "GET",
        agent: false,
        headers: { accept: "application/json", "user-agent": "staysgreen-mcp" },
        lookup: lookupPinned as never,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers["content-type"] ?? "");
        const length = Number(res.headers["content-length"] ?? "");
        if (status < 200 || status >= 300) {
          res.resume();
          finish({ status, contentType, text: "" });
          return;
        }
        if (Number.isFinite(length) && length > maxBytes) {
          res.destroy();
          finish(null);
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            res.destroy();
            finish(null);
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => finish({ status, contentType, text: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", () => finish(null));
      },
    );
    timer = setTimeout(() => {
      req.destroy();
      finish(null);
    }, timeoutMs);
    req.on("error", () => finish(null));
    req.end();
  });
}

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
    let status: number;
    let contentTypeRaw: string;
    let text: string | null;
    if (deps.fetchFn) {
      const res = await deps.fetchFn(url, {
        redirect: "error",
        signal: AbortSignal.timeout(3000),
        headers: { accept: "application/json", "user-agent": "staysgreen-mcp" },
      });
      status = res.status;
      contentTypeRaw = res.headers.get("content-type") ?? "";
      text = status >= 200 && status < 300 ? await readBoundedText(res, CIMD_MAX_BYTES) : null;
    } else {
      const res = await httpsGetPinned(parsed, addresses, CIMD_MAX_BYTES);
      if (!res) return null;
      status = res.status;
      contentTypeRaw = res.contentType;
      text = res.text;
    }
    if (status < 200 || status >= 300) return null;
    const contentType = contentTypeRaw.split(";")[0]!.trim().toLowerCase();
    if (contentType !== "application/json" && !contentType.endsWith("+json")) return null;
    if (text === null) return null;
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
