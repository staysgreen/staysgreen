/**
 * Scoped REST API personal access tokens (PATs).
 *
 * Token format: `sg_pat_<32 random bytes base64url>`. Only the SHA-256 hash is
 * persisted; the plaintext is returned once at creation time. The display
 * prefix stored alongside the hash is `sg_pat_` plus the first 8 random chars.
 *
 * Scope vocabulary: compact domain `read`/`write` pairs plus workspace and
 * account scopes. `write` implies `read` and `workspace:admin` implies
 * `workspace:read` (same convention as the MCP scopes). Effective permission
 * is always the intersection of the token scopes and the user's current
 * workspace role.
 */
import { createHash, randomBytes } from "node:crypto";
import type { ApiToken } from "@staysgreen/db";
import type { Repos } from "./repositories";
import { expandScopes, hasScopes } from "./mcp/scopes";

export const API_TOKEN_PREFIX = "sg_pat_";
/** Maximum bearer length accepted before hashing (avoid hashing huge inputs). */
const MAX_TOKEN_LENGTH = 4096;

export interface ApiScopeDefinition {
  name: string;
  title: string;
  description: string;
  group: string;
}

export interface ApiScopePreset {
  id: string;
  title: string;
  description: string;
  scopes: string[];
}

export const REST_SCOPES: ApiScopeDefinition[] = [
  { name: "account:read", title: "Account read", description: "Read your profile and active workspace context.", group: "Account" },
  { name: "account:write", title: "Account write", description: "Update your profile name (not password or login sessions).", group: "Account" },
  { name: "monitors:read", title: "Monitors read", description: "List monitors, checks, incidents and uptime.", group: "Monitoring" },
  { name: "monitors:write", title: "Monitors write", description: "Create, update, import, export, bulk-edit, rotate tokens and delete monitors.", group: "Monitoring" },
  { name: "incidents:read", title: "Incidents read", description: "Read incident timelines and updates.", group: "Monitoring" },
  { name: "incidents:write", title: "Incidents write", description: "Acknowledge incidents, edit notes and add timeline updates.", group: "Monitoring" },
  { name: "maintenance:read", title: "Maintenance read", description: "List maintenance windows.", group: "Monitoring" },
  { name: "maintenance:write", title: "Maintenance write", description: "Create, update and delete maintenance windows.", group: "Monitoring" },
  { name: "channels:read", title: "Channels read", description: "List notification channels.", group: "Notifications" },
  { name: "channels:write", title: "Channels write", description: "Create, update, test and delete notification channels.", group: "Notifications" },
  { name: "notifications:read", title: "Notifications read", description: "Read your in-app notifications.", group: "Notifications" },
  { name: "notifications:write", title: "Notifications write", description: "Mark your in-app notifications read.", group: "Notifications" },
  { name: "statuspages:read", title: "Status pages read", description: "Read status pages, component groups and domains.", group: "Status pages" },
  { name: "statuspages:write", title: "Status pages write", description: "Create, update and delete status pages, groups, domains and logos.", group: "Status pages" },
  { name: "workspace:read", title: "Workspace read", description: "Read workspace details, members and server features.", group: "Workspace" },
  { name: "workspace:admin", title: "Workspace admin", description: "Change workspace settings, members, invites and ownership (admin+ role still required).", group: "Workspace" },
  { name: "audit:read", title: "Audit log read", description: "Read the workspace audit trail (admin+ role still required).", group: "Workspace" },
];

export const REST_PRESETS: ApiScopePreset[] = [
  {
    id: "read_only",
    title: "Read-only",
    description: "Inspect monitors, incidents, status pages, channels, workspace data and audit logs.",
    scopes: [
      "account:read",
      "monitors:read",
      "incidents:read",
      "maintenance:read",
      "channels:read",
      "notifications:read",
      "statuspages:read",
      "workspace:read",
      "audit:read",
    ],
  },
  {
    id: "operator",
    title: "Operator",
    description: "Day-to-day monitoring and status page operations, without workspace administration.",
    scopes: [
      "account:read",
      "account:write",
      "monitors:read",
      "monitors:write",
      "incidents:read",
      "incidents:write",
      "maintenance:read",
      "maintenance:write",
      "channels:read",
      "channels:write",
      "notifications:read",
      "notifications:write",
      "statuspages:read",
      "statuspages:write",
      "workspace:read",
    ],
  },
  {
    id: "admin",
    title: "Admin",
    description: "Operator plus workspace administration and audit logs (your workspace role still caps every call).",
    scopes: [
      "account:read",
      "account:write",
      "monitors:read",
      "monitors:write",
      "incidents:read",
      "incidents:write",
      "maintenance:read",
      "maintenance:write",
      "channels:read",
      "channels:write",
      "notifications:read",
      "notifications:write",
      "statuspages:read",
      "statuspages:write",
      "workspace:read",
      "workspace:admin",
      "audit:read",
    ],
  },
  {
    id: "full",
    title: "Full access",
    description: "Every REST scope this user's workspace role permits.",
    scopes: [
      "account:read",
      "account:write",
      "monitors:read",
      "monitors:write",
      "incidents:read",
      "incidents:write",
      "maintenance:read",
      "maintenance:write",
      "channels:read",
      "channels:write",
      "notifications:read",
      "notifications:write",
      "statuspages:read",
      "statuspages:write",
      "workspace:read",
      "workspace:admin",
      "audit:read",
    ],
  },
];

const KNOWN_SCOPES = new Set(REST_SCOPES.map((scope) => scope.name));

export function isKnownApiScope(name: string): boolean {
  return KNOWN_SCOPES.has(name);
}

export function generateApiToken(): string {
  return `${API_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function hashApiToken(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

/** Non-secret display label: `sg_pat_` + the first 8 random characters. */
export function apiTokenPrefixFor(raw: string): string {
  const rest = raw.startsWith(API_TOKEN_PREFIX) ? raw.slice(API_TOKEN_PREFIX.length) : raw;
  return `${API_TOKEN_PREFIX}${rest.slice(0, 8)}`;
}

export function isApiTokenBearer(raw: string): boolean {
  return raw.startsWith(API_TOKEN_PREFIX);
}

/** Validates a raw bearer token against the database (hash lookup + state checks). */
export async function authenticateApiToken(
  rawToken: string,
  repos: Pick<Repos, "getApiTokenByHash">,
  now: Date = new Date(),
): Promise<ApiToken | null> {
  if (!rawToken || rawToken.length > MAX_TOKEN_LENGTH || !isApiTokenBearer(rawToken)) return null;
  const row = await repos.getApiTokenByHash(hashApiToken(rawToken));
  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return null;
  return row;
}

export function tokenHasScopes(granted: string[], required: string[]): boolean {
  return hasScopes(granted, required);
}

export function expandedTokenScopes(granted: string[]): string[] {
  return [...expandScopes(granted)];
}

export function missingTokenScopes(granted: string[], required: string[]): string[] {
  const effective = expandScopes(granted);
  return required.filter((scope) => !effective.has(scope));
}

export interface ApiTokenDto {
  id: string;
  name: string;
  tokenPrefix: string;
  workspaceId: string | null;
  scopes: string[];
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  lastUsedIp: string | null;
  revokedAt: Date | null;
  createdAt: Date;
  active: boolean;
}

/** Public token shape — never includes the hash or plaintext secret. */
export function apiTokenDto(row: ApiToken, now: number = Date.now()): ApiTokenDto {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    workspaceId: row.workspaceId,
    scopes: row.scopes,
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    lastUsedIp: row.lastUsedIp,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    active: !row.revokedAt && (!row.expiresAt || row.expiresAt.getTime() > now),
  };
}

export type ApiTokenRouteAccess =
  | { kind: "scopes"; scopes: string[] }
  | { kind: "session_only" };

interface RouteRule {
  method: string;
  pattern: RegExp;
  access: ApiTokenRouteAccess;
}

const scopes = (...required: string[]): ApiTokenRouteAccess => ({ kind: "scopes", scopes: required });
const sessionOnly: ApiTokenRouteAccess = { kind: "session_only" };

/**
 * Route → scope map for PAT authorization. More specific paths must come
 * before `:id` patterns. Unknown authenticated routes are denied to PATs by
 * the middleware (`apiTokenRouteAccess` returns null), so a newly added route
 * must be mapped explicitly here.
 */
const ROUTE_RULES: RouteRule[] = [
  // account & credential management
  { method: "GET", pattern: /^\/v1\/auth\/me$/, access: scopes("account:read") },
  { method: "PATCH", pattern: /^\/v1\/auth\/me$/, access: scopes("account:write") },
  { method: "POST", pattern: /^\/v1\/auth\/password$/, access: sessionOnly },
  { method: "POST", pattern: /^\/v1\/auth\/resend-verification$/, access: sessionOnly },
  { method: "GET", pattern: /^\/v1\/auth\/2fa\/status$/, access: sessionOnly },
  { method: "POST", pattern: /^\/v1\/auth\/2fa\/(?:setup|enable|disable|recovery-codes\/regenerate)$/, access: sessionOnly },
  { method: "GET", pattern: /^\/v1\/auth\/sessions$/, access: sessionOnly },
  { method: "POST", pattern: /^\/v1\/auth\/sessions\/revoke-others$/, access: sessionOnly },
  { method: "DELETE", pattern: /^\/v1\/auth\/sessions\/[^/]+$/, access: sessionOnly },
  { method: "POST", pattern: /^\/v1\/auth\/logout$/, access: sessionOnly },
  { method: "GET", pattern: /^\/v1\/features$/, access: scopes("workspace:read") },
  { method: "GET", pattern: /^\/v1\/onboarding$/, access: scopes("workspace:read") },

  // API token management itself is session-only (a PAT cannot mint credentials).
  { method: "GET", pattern: /^\/v1\/api-tokens\/meta$/, access: scopes("account:read") },
  { method: "GET", pattern: /^\/v1\/api-tokens$/, access: sessionOnly },
  { method: "POST", pattern: /^\/v1\/api-tokens$/, access: sessionOnly },
  { method: "DELETE", pattern: /^\/v1\/api-tokens\/[^/]+$/, access: sessionOnly },

  // MCP management/OAuth-approval routes are session-only for PATs too.
  { method: "GET", pattern: /^\/v1\/mcp(?:\/.*)?$/, access: sessionOnly },
  { method: "POST", pattern: /^\/v1\/mcp(?:\/.*)?$/, access: sessionOnly },
  { method: "PATCH", pattern: /^\/v1\/mcp(?:\/.*)?$/, access: sessionOnly },
  { method: "DELETE", pattern: /^\/v1\/mcp(?:\/.*)?$/, access: sessionOnly },

  // workspaces, members, invites, audit logs
  { method: "GET", pattern: /^\/v1\/workspaces$/, access: scopes("workspace:read") },
  { method: "POST", pattern: /^\/v1\/workspaces$/, access: scopes("workspace:admin") },
  { method: "GET", pattern: /^\/v1\/workspaces\/[^/]+$/, access: scopes("workspace:read") },
  { method: "PATCH", pattern: /^\/v1\/workspaces\/[^/]+$/, access: scopes("workspace:admin") },
  { method: "DELETE", pattern: /^\/v1\/workspaces\/[^/]+$/, access: scopes("workspace:admin") },
  { method: "POST", pattern: /^\/v1\/workspaces\/[^/]+\/transfer-ownership$/, access: scopes("workspace:admin") },
  { method: "GET", pattern: /^\/v1\/workspaces\/[^/]+\/members$/, access: scopes("workspace:read") },
  { method: "DELETE", pattern: /^\/v1\/workspaces\/[^/]+\/members\/[^/]+$/, access: scopes("workspace:admin") },
  { method: "PATCH", pattern: /^\/v1\/workspaces\/[^/]+\/members\/[^/]+$/, access: scopes("workspace:admin") },
  { method: "GET", pattern: /^\/v1\/workspaces\/[^/]+\/invites$/, access: scopes("workspace:admin") },
  { method: "POST", pattern: /^\/v1\/workspaces\/[^/]+\/invites$/, access: scopes("workspace:admin") },
  { method: "DELETE", pattern: /^\/v1\/workspaces\/[^/]+\/invites\/[^/]+$/, access: scopes("workspace:admin") },
  { method: "GET", pattern: /^\/v1\/workspaces\/[^/]+\/audit-logs$/, access: scopes("audit:read") },
  { method: "POST", pattern: /^\/v1\/invites\/accept$/, access: scopes("workspace:admin") },

  // monitors & incidents (specific paths before /monitors/:id)
  { method: "GET", pattern: /^\/v1\/monitors$/, access: scopes("monitors:read") },
  { method: "POST", pattern: /^\/v1\/monitors$/, access: scopes("monitors:write") },
  { method: "POST", pattern: /^\/v1\/monitors\/bulk$/, access: scopes("monitors:write") },
  { method: "GET", pattern: /^\/v1\/monitors\/export$/, access: scopes("monitors:read") },
  { method: "POST", pattern: /^\/v1\/monitors\/import$/, access: scopes("monitors:write") },
  { method: "GET", pattern: /^\/v1\/monitors\/[^/]+$/, access: scopes("monitors:read") },
  { method: "PATCH", pattern: /^\/v1\/monitors\/[^/]+$/, access: scopes("monitors:write") },
  { method: "DELETE", pattern: /^\/v1\/monitors\/[^/]+$/, access: scopes("monitors:write") },
  { method: "POST", pattern: /^\/v1\/monitors\/[^/]+\/regenerate-token$/, access: scopes("monitors:write") },
  { method: "GET", pattern: /^\/v1\/monitors\/[^/]+\/checks$/, access: scopes("monitors:read") },
  { method: "GET", pattern: /^\/v1\/monitors\/[^/]+\/incidents$/, access: scopes("monitors:read") },
  { method: "GET", pattern: /^\/v1\/monitors\/[^/]+\/uptime$/, access: scopes("monitors:read") },
  { method: "POST", pattern: /^\/v1\/monitors\/[^/]+\/incidents\/[^/]+\/acknowledge$/, access: scopes("incidents:write") },
  { method: "PATCH", pattern: /^\/v1\/monitors\/[^/]+\/incidents\/[^/]+$/, access: scopes("incidents:write") },
  { method: "GET", pattern: /^\/v1\/monitors\/[^/]+\/incidents\/[^/]+\/updates$/, access: scopes("incidents:read") },
  { method: "POST", pattern: /^\/v1\/monitors\/[^/]+\/incidents\/[^/]+\/updates$/, access: scopes("incidents:write") },

  // maintenance windows
  { method: "GET", pattern: /^\/v1\/maintenance-windows$/, access: scopes("maintenance:read") },
  { method: "POST", pattern: /^\/v1\/maintenance-windows$/, access: scopes("maintenance:write") },
  { method: "PATCH", pattern: /^\/v1\/maintenance-windows\/[^/]+$/, access: scopes("maintenance:write") },
  { method: "DELETE", pattern: /^\/v1\/maintenance-windows\/[^/]+$/, access: scopes("maintenance:write") },

  // notification channels
  { method: "GET", pattern: /^\/v1\/notification-channels$/, access: scopes("channels:read") },
  { method: "POST", pattern: /^\/v1\/notification-channels$/, access: scopes("channels:write") },
  { method: "PATCH", pattern: /^\/v1\/notification-channels\/[^/]+$/, access: scopes("channels:write") },
  { method: "DELETE", pattern: /^\/v1\/notification-channels\/[^/]+$/, access: scopes("channels:write") },
  { method: "POST", pattern: /^\/v1\/notification-channels\/[^/]+\/test$/, access: scopes("channels:write") },
  { method: "GET", pattern: /^\/v1\/notification-deliveries$/, access: scopes("channels:read") },
  { method: "POST", pattern: /^\/v1\/notification-deliveries\/[^/]+\/retry$/, access: scopes("channels:write") },

  // status pages, domains, groups
  { method: "GET", pattern: /^\/v1\/status-pages$/, access: scopes("statuspages:read") },
  { method: "POST", pattern: /^\/v1\/status-pages$/, access: scopes("statuspages:write") },
  { method: "GET", pattern: /^\/v1\/status-pages\/[^/]+$/, access: scopes("statuspages:read") },
  { method: "PATCH", pattern: /^\/v1\/status-pages\/[^/]+$/, access: scopes("statuspages:write") },
  { method: "DELETE", pattern: /^\/v1\/status-pages\/[^/]+$/, access: scopes("statuspages:write") },
  { method: "POST", pattern: /^\/v1\/status-pages\/[^/]+\/logo$/, access: scopes("statuspages:write") },
  { method: "DELETE", pattern: /^\/v1\/status-pages\/[^/]+\/logo$/, access: scopes("statuspages:write") },
  { method: "GET", pattern: /^\/v1\/status-pages\/[^/]+\/domains$/, access: scopes("statuspages:read") },
  { method: "POST", pattern: /^\/v1\/status-pages\/[^/]+\/domains$/, access: scopes("statuspages:write") },
  { method: "POST", pattern: /^\/v1\/status-pages\/[^/]+\/domains\/[^/]+\/verify$/, access: scopes("statuspages:write") },
  { method: "DELETE", pattern: /^\/v1\/status-pages\/[^/]+\/domains\/[^/]+$/, access: scopes("statuspages:write") },
  { method: "GET", pattern: /^\/v1\/status-pages\/[^/]+\/groups$/, access: scopes("statuspages:read") },
  { method: "POST", pattern: /^\/v1\/status-pages\/[^/]+\/groups\/reorder$/, access: scopes("statuspages:write") },
  { method: "POST", pattern: /^\/v1\/status-pages\/[^/]+\/groups$/, access: scopes("statuspages:write") },
  { method: "PATCH", pattern: /^\/v1\/status-pages\/[^/]+\/groups\/[^/]+$/, access: scopes("statuspages:write") },
  { method: "DELETE", pattern: /^\/v1\/status-pages\/[^/]+\/groups\/[^/]+$/, access: scopes("statuspages:write") },

  // in-app notifications
  { method: "GET", pattern: /^\/v1\/notifications$/, access: scopes("notifications:read") },
  { method: "GET", pattern: /^\/v1\/notifications\/unread-count$/, access: scopes("notifications:read") },
  { method: "POST", pattern: /^\/v1\/notifications\/read-all$/, access: scopes("notifications:write") },
  { method: "POST", pattern: /^\/v1\/notifications\/[^/]+\/read$/, access: scopes("notifications:write") },
];

/** Returns the required access for a PAT on this route, or null when unmapped. */
export function apiTokenRouteAccess(method: string, path: string): ApiTokenRouteAccess | null {
  const normalizedPath = path.length > 1 ? path.replace(/\/+$/, "") : path;
  const upper = method.toUpperCase();
  for (const rule of ROUTE_RULES) {
    if (rule.method === upper && rule.pattern.test(normalizedPath)) return rule.access;
  }
  return null;
}

/** Extracts a workspace id from `/v1/workspaces/:id...` paths (for workspace pinning). */
export function workspaceIdFromPath(path: string): string | null {
  const match = /^\/v1\/workspaces\/([^/]+)(?:\/|$)/.exec(path);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}
