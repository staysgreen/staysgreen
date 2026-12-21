import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ApiToken, Database, Monitor, Workspace } from "@staysgreen/db";
import { createApp } from "./app";
import { signSession } from "./auth";
import {
  apiTokenDto,
  apiTokenPrefixFor,
  apiTokenRouteAccess,
  authenticateApiToken,
  expandedTokenScopes,
  generateApiToken,
  hashApiToken,
  isApiTokenBearer,
  missingTokenScopes,
  tokenHasScopes,
  workspaceIdFromPath,
  type ApiTokenDto,
} from "./api-tokens";
import { redactAuditValue, redactSecretsDeep } from "./mcp/server";
import type { Repos } from "./repositories";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const OTHER_USER_ID = "22222222-2222-2222-2222-222222222222";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const WS2_ID = "77777777-7777-7777-7777-777777777777";
const MONITOR_ID = "33333333-3333-3333-3333-333333333333";
const PUSH_TOKEN = "99999999-9999-9999-9999-999999999999";

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

function workspace(id: string, name: string): Workspace {
  return {
    id,
    name,
    digestEnabled: false,
    digestDay: 1,
    retentionDays: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: MONITOR_ID,
    userId: USER_ID,
    workspaceId: WS_ID,
    name: "site",
    type: "http",
    target: "https://example.com",
    port: null,
    intervalSeconds: 60,
    timeoutSeconds: 30,
    status: "up",
    failureThreshold: 1,
    consecutiveFailures: 0,
    minFailedRegions: 1,
    responseTimeThresholdMs: null,
    responseTimeThresholdConsecutive: 3,
    consecutiveSlow: 0,
    notifyEmail: null,
    slackWebhookUrl: null,
    telegramChatId: null,
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
    domainExpiresAt: null,
    keyword: null,
    invertKeyword: false,
    httpMethod: null,
    httpHeaders: null,
    httpBody: null,
    httpExpectedStatus: null,
    httpAssertions: null,
    snoozedUntil: null,
    snoozedAt: null,
    snoozedBy: null,
    snoozeReason: null,
    alertReminderMinutes: null,
    maxReminders: 3,
    escalationChannelId: null,
    pushToken: null,
    lastPushedAt: null,
    graceSeconds: null,
    cronExpression: null,
    cronTimezone: null,
    maxRunSeconds: null,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastDurationMs: null,
    dnsRecordType: null,
    dnsExpectedValue: null,
    grpcService: null,
    grpcTls: false,
    whoisServer: null,
    smtpStartTls: false,
    lastCheckedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

const jwt = () => signSession(USER_ID, JWT_SECRET);
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

interface SeedTokenOptions {
  userId?: string;
  workspaceId?: string | null;
  scopes?: string[];
  expiresAt?: Date | null;
  revokedAt?: Date | null;
  lastUsedAt?: Date | null;
  raw?: string;
}

function createHarness(options: {
  memberships?: Array<{ workspaceId: string; role: string }>;
} = {}) {
  const workspaces = new Map<string, Workspace>([
    [WS_ID, workspace(WS_ID, "Primary")],
    [WS2_ID, workspace(WS2_ID, "Second")],
  ]);
  const members = new Map<string, string>();
  const memberRows = options.memberships ?? [{ workspaceId: WS_ID, role: "owner" }];
  for (const m of memberRows) members.set(`${m.workspaceId}:${USER_ID}`, m.role);

  const tokens = new Map<string, ApiToken>();
  const tokensByHash = new Map<string, ApiToken>();
  const auditInserts: Array<Record<string, unknown>> = [];
  const monitor = makeMonitor();
  let currentMonitor: Monitor | null = monitor;

  const raw = {
    touchApiToken: vi.fn(async (id: string, ip: string | null) => {
      const row = tokens.get(id);
      if (row) {
        row.lastUsedAt = new Date();
        row.lastUsedIp = ip;
      }
    }),
    createApiToken: vi.fn(async (values: Record<string, unknown>) => {
      const row = {
        id: randomUUID(),
        expiresAt: null,
        lastUsedAt: null,
        lastUsedIp: null,
        revokedAt: null,
        createdAt: new Date(),
        ...values,
      } as unknown as ApiToken;
      tokens.set(row.id, row);
      tokensByHash.set(row.tokenHash, row);
      return row;
    }),
    getApiTokenByHash: vi.fn(async (hash: string) => tokensByHash.get(hash) ?? null),
    listApiTokensForUser: vi.fn(async (userId: string) =>
      [...tokens.values()].filter((t) => t.userId === userId),
    ),
    getApiTokenForUser: vi.fn(async (id: string, userId: string) => {
      const row = tokens.get(id);
      return row && row.userId === userId ? row : null;
    }),
    revokeApiToken: vi.fn(async (id: string, userId: string) => {
      const row = tokens.get(id);
      if (row && row.userId === userId && !row.revokedAt) {
        row.revokedAt = new Date();
        return true;
      }
      return false;
    }),
    insertAuditLog: vi.fn(async (values: Record<string, unknown>) => {
      auditInserts.push(values);
    }),
    incrementRateLimitBucket: vi.fn(async () => ({
      count: 1,
      windowStart: new Date(),
      retryAfterSeconds: 60,
    })),
    decrementRateLimitBucket: vi.fn(async () => undefined),
    resetRateLimitBuckets: vi.fn(async () => undefined),
    insertAuthEvent: vi.fn(async () => undefined),
    listMonitors: vi.fn(async (workspaceId: string) =>
      currentMonitor && currentMonitor.workspaceId === workspaceId ? [currentMonitor] : [],
    ),
    getMonitor: vi.fn(async (id: string, workspaceId: string) =>
      currentMonitor && currentMonitor.id === id && currentMonitor.workspaceId === workspaceId
        ? currentMonitor
        : null,
    ),
    insertMonitor: vi.fn(async (workspaceId: string, userId: string, values: Record<string, unknown>) => {
      currentMonitor = makeMonitor({
        id: MONITOR_ID,
        workspaceId,
        userId,
        name: String(values.name ?? "new"),
        type: (values.type as Monitor["type"]) ?? "http",
        target: String(values.target ?? "https://example.com"),
      });
      return currentMonitor;
    }),
    updateMonitor: vi.fn(async (_id: string, _ws: string, patch: Record<string, unknown>) => {
      if (!currentMonitor) return null;
      currentMonitor = { ...currentMonitor, ...patch } as Monitor;
      return currentMonitor;
    }),
    deleteMonitor: vi.fn(async () => {
      currentMonitor = null;
      return true;
    }),
    listMaintenanceWindows: vi.fn(async () => []),
    listMonitorNotificationChannelMap: vi.fn(async () => new Map<string, string[]>()),
    listMonitorNotificationChannelIds: vi.fn(async () => []),
    ownsNotificationChannels: vi.fn(async () => true),
    setMonitorNotificationChannels: vi.fn(async () => undefined),
    getUserById: vi.fn(async (id: string) => ({
      id,
      email: "a@example.com",
      name: "Ada",
      passwordHash: "scrypt$00$00",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    })),
    updateUser: vi.fn(async (id: string, patch: { name?: string | null }) => ({
      id,
      email: "a@example.com",
      name: patch.name ?? "Ada",
      passwordHash: "scrypt$00$00",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    })),
    getMember: vi.fn(async (workspaceId: string, userId: string) => {
      const role = members.get(`${workspaceId}:${userId}`);
      return role
        ? { workspaceId, userId, role, createdAt: new Date("2026-01-01T00:00:00Z") }
        : null;
    }),
    getWorkspace: vi.fn(async (id: string) => workspaces.get(id) ?? null),
    listWorkspacesForUser: vi.fn(async (userId: string) => {
      if (userId !== USER_ID) return [];
      return [...workspaces.values()]
        .filter((w) => members.has(`${w.id}:${userId}`))
        .map((w) => ({ workspace: w, role: members.get(`${w.id}:${userId}`)! }));
    }),
    listMembers: vi.fn(async (workspaceId: string) => {
      const role = members.get(`${workspaceId}:${USER_ID}`);
      if (!role) return [];
      return [
        {
          member: { workspaceId, userId: USER_ID, role, createdAt: new Date("2026-01-01T00:00:00Z") },
          user: { id: USER_ID, email: "a@example.com", name: "Ada", passwordHash: null, createdAt: new Date("2026-01-01T00:00:00Z") },
        },
      ];
    }),
    updateWorkspace: vi.fn(async (id: string, patch: Record<string, unknown>) => {
      const found = workspaces.get(id);
      if (!found) return null;
      const updated = { ...found, ...patch };
      workspaces.set(id, updated);
      return updated;
    }),
    listAuditLogs: vi.fn(async () => ({ logs: [], hasMore: false })),
    createWorkspace: vi.fn(async (values: { name: string }) => workspace(randomUUID(), values.name)),
    addMember: vi.fn(async (values: { workspaceId: string; userId: string; role: string }) => {
      members.set(`${values.workspaceId}:${values.userId}`, values.role);
      return { ...values, createdAt: new Date() };
    }),
    getSession: vi.fn(async () => null),
    touchSession: vi.fn(async () => undefined),
    getStatusPageBySlug: vi.fn(async () => null),
    getDomainByHost: vi.fn(async () => null),
    getMonitorByPushToken: vi.fn(async () => null),
    recordPushPing: vi.fn(async () => undefined),
  };

  const repos = raw as unknown as Repos;
  const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });

  function seedToken(opts: SeedTokenOptions = {}) {
    const tokenRaw = opts.raw ?? generateApiToken();
    const row = {
      id: randomUUID(),
      userId: opts.userId ?? USER_ID,
      workspaceId: opts.workspaceId ?? null,
      tokenHash: hashApiToken(tokenRaw),
      tokenPrefix: apiTokenPrefixFor(tokenRaw),
      name: "CI token",
      scopes: opts.scopes ?? ["monitors:read"],
      expiresAt: opts.expiresAt ?? null,
      lastUsedAt: opts.lastUsedAt ?? null,
      lastUsedIp: null,
      revokedAt: opts.revokedAt ?? null,
      createdAt: new Date("2026-01-01T00:00:00Z"),
    } satisfies ApiToken;
    tokens.set(row.id, row);
    tokensByHash.set(row.tokenHash, row);
    return { raw: tokenRaw, row };
  }

  return {
    app,
    repos,
    raw,
    workspaces,
    members,
    tokens,
    auditInserts,
    seedToken,
    getMonitorRow: () => currentMonitor,
    setMonitor: (next: Monitor | null) => {
      currentMonitor = next;
    },
  };
}

describe("API token primitives", () => {
  it("generates sg_pat_ tokens with safe hashes and display prefixes", () => {
    const token = generateApiToken();
    expect(token.startsWith("sg_pat_")).toBe(true);
    expect(token.length).toBeGreaterThan(40);
    expect(generateApiToken()).not.toBe(token);

    const hash = hashApiToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(token);
    expect(hashApiToken(token)).toBe(hash);

    const prefix = apiTokenPrefixFor(token);
    expect(prefix).toBe(`sg_pat_${token.slice("sg_pat_".length, "sg_pat_".length + 8)}`);
    expect(prefix.length).toBe(15);
    expect(token.startsWith(prefix)).toBe(true);
    expect(prefix).not.toBe(token);

    expect(isApiTokenBearer(token)).toBe(true);
    expect(isApiTokenBearer("eyJhbGciOiJIUzI1NiJ9.payload.sig")).toBe(false);
    expect(isApiTokenBearer("sgmcp_abc")).toBe(false);
  });

  it("authenticates by hash and rejects unknown, revoked, expired and malformed tokens", async () => {
    const token = generateApiToken();
    const row: ApiToken = {
      id: "id",
      userId: USER_ID,
      workspaceId: null,
      tokenHash: hashApiToken(token),
      tokenPrefix: apiTokenPrefixFor(token),
      name: "test",
      scopes: ["monitors:read"],
      expiresAt: new Date(Date.now() + 60_000),
      lastUsedAt: null,
      lastUsedIp: null,
      revokedAt: null,
      createdAt: new Date(),
    };
    const byHash = new Map([[row.tokenHash, row]]);
    const repos = {
      getApiTokenByHash: vi.fn(async (hash: string) => byHash.get(hash) ?? null),
    };

    expect(await authenticateApiToken(token, repos)).toEqual(row);
    expect(await authenticateApiToken("wrong", repos)).toBeNull();
    expect(await authenticateApiToken("", repos)).toBeNull();
    expect(await authenticateApiToken("sg_pat_" + "x".repeat(5000), repos)).toBeNull();

    byHash.set(row.tokenHash, { ...row, revokedAt: new Date() });
    expect(await authenticateApiToken(token, repos)).toBeNull();
    byHash.set(row.tokenHash, { ...row, expiresAt: new Date(Date.now() - 1) });
    expect(await authenticateApiToken(token, repos)).toBeNull();
    byHash.set(row.tokenHash, { ...row, expiresAt: new Date(Date.now()) });
    expect(await authenticateApiToken(token, repos)).toBeNull();
    byHash.delete(row.tokenHash);
    expect(await authenticateApiToken(token, repos)).toBeNull();
    expect(repos.getApiTokenByHash).toHaveBeenCalledWith(hashApiToken(token));
  });

  it("expands and checks scopes (write implies read, workspace:admin implies workspace:read)", () => {
    expect(expandedTokenScopes(["monitors:write", "workspace:admin"])).toEqual(
      expect.arrayContaining(["monitors:write", "monitors:read", "workspace:admin", "workspace:read"]),
    );
    expect(tokenHasScopes(["monitors:write"], ["monitors:read"])).toBe(true);
    expect(tokenHasScopes(["monitors:read"], ["monitors:write"])).toBe(false);
    expect(missingTokenScopes(["monitors:read"], ["monitors:read", "monitors:write"])).toEqual([
      "monitors:write",
    ]);
    expect(tokenHasScopes([], [])).toBe(true);
  });

  it("projects public token DTOs without hash or plaintext", () => {
    const token = generateApiToken();
    const row: ApiToken = {
      id: "id",
      userId: USER_ID,
      workspaceId: WS_ID,
      tokenHash: hashApiToken(token),
      tokenPrefix: apiTokenPrefixFor(token),
      name: "CI",
      scopes: ["monitors:read"],
      expiresAt: new Date(Date.now() + 60_000),
      lastUsedAt: null,
      lastUsedIp: null,
      revokedAt: null,
      createdAt: new Date("2026-01-01T00:00:00Z"),
    };
    const dto = apiTokenDto(row);
    expect(dto.active).toBe(true);
    expect(JSON.stringify(dto)).not.toContain(row.tokenHash);
    expect(JSON.stringify(dto)).not.toContain(token);
    expect(apiTokenDto({ ...row, revokedAt: new Date() }).active).toBe(false);
    expect(apiTokenDto({ ...row, expiresAt: new Date(Date.now() - 1) }).active).toBe(false);
  });
});

describe("API token route scope map", () => {
  it("maps read/write routes to the compact domain scopes", () => {
    expect(apiTokenRouteAccess("GET", "/v1/monitors")).toEqual({ kind: "scopes", scopes: ["monitors:read"] });
    expect(apiTokenRouteAccess("POST", "/v1/monitors")).toEqual({ kind: "scopes", scopes: ["monitors:write"] });
    expect(apiTokenRouteAccess("DELETE", `/v1/monitors/${MONITOR_ID}`)).toEqual({
      kind: "scopes",
      scopes: ["monitors:write"],
    });
    expect(apiTokenRouteAccess("GET", `/v1/monitors/${MONITOR_ID}/checks`)).toEqual({
      kind: "scopes",
      scopes: ["monitors:read"],
    });
    expect(
      apiTokenRouteAccess(
        "POST",
        `/v1/monitors/${MONITOR_ID}/incidents/11111111-1111-1111-1111-111111111111/acknowledge`,
      ),
    ).toEqual({ kind: "scopes", scopes: ["incidents:write"] });
    expect(
      apiTokenRouteAccess("GET", `/v1/monitors/${MONITOR_ID}/incidents/11111111-1111-1111-1111-111111111111/updates`),
    ).toEqual({ kind: "scopes", scopes: ["incidents:read"] });
    expect(apiTokenRouteAccess("GET", `/v1/status-pages/${MONITOR_ID}/domains`)).toEqual({
      kind: "scopes",
      scopes: ["statuspages:read"],
    });
    expect(apiTokenRouteAccess("POST", `/v1/status-pages/${MONITOR_ID}/groups/reorder`)).toEqual({
      kind: "scopes",
      scopes: ["statuspages:write"],
    });
    expect(apiTokenRouteAccess("PATCH", "/v1/notification-channels/x")).toEqual({
      kind: "scopes",
      scopes: ["channels:write"],
    });
    expect(apiTokenRouteAccess("GET", "/v1/notification-deliveries")).toEqual({
      kind: "scopes",
      scopes: ["channels:read"],
    });
    expect(apiTokenRouteAccess("POST", `/v1/notification-deliveries/${MONITOR_ID}/retry`)).toEqual({
      kind: "scopes",
      scopes: ["channels:write"],
    });
    expect(apiTokenRouteAccess("GET", `/v1/workspaces/${WS_ID}/audit-logs`)).toEqual({
      kind: "scopes",
      scopes: ["audit:read"],
    });
    expect(apiTokenRouteAccess("PATCH", `/v1/workspaces/${WS_ID}`)).toEqual({
      kind: "scopes",
      scopes: ["workspace:admin"],
    });
    expect(apiTokenRouteAccess("GET", "/v1/notifications/unread-count")).toEqual({
      kind: "scopes",
      scopes: ["notifications:read"],
    });
    expect(apiTokenRouteAccess("GET", "/v1/auth/me/")).toEqual({ kind: "scopes", scopes: ["account:read"] });
    expect(apiTokenRouteAccess("GET", "/v1/api-tokens/meta")).toEqual({
      kind: "scopes",
      scopes: ["account:read"],
    });
  });

  it("marks credential-management routes session-only and unknown routes unmapped", () => {
    for (const [method, path] of [
      ["GET", "/v1/api-tokens"],
      ["POST", "/v1/api-tokens"],
      ["DELETE", `/v1/api-tokens/${MONITOR_ID}`],
      ["POST", "/v1/auth/password"],
      ["POST", "/v1/auth/resend-verification"],
      ["GET", "/v1/auth/2fa/status"],
      ["POST", "/v1/auth/2fa/setup"],
      ["POST", "/v1/auth/2fa/enable"],
      ["POST", "/v1/auth/2fa/disable"],
      ["POST", "/v1/auth/2fa/recovery-codes/regenerate"],
      ["GET", "/v1/auth/sessions"],
      ["DELETE", `/v1/auth/sessions/${MONITOR_ID}`],
      ["POST", "/v1/auth/sessions/revoke-others"],
      ["POST", "/v1/auth/logout"],
      ["GET", "/v1/mcp/meta"],
      ["GET", "/v1/mcp/tokens"],
      ["POST", "/v1/mcp/tokens"],
      ["DELETE", `/v1/mcp/tokens/${MONITOR_ID}`],
    ] as const) {
      expect(apiTokenRouteAccess(method, path)).toEqual({ kind: "session_only" });
    }
    expect(apiTokenRouteAccess("GET", "/v1/unknown")).toBeNull();
    expect(apiTokenRouteAccess("PUT", "/v1/monitors")).toBeNull();
  });

  it("extracts workspace ids from workspace paths", () => {
    expect(workspaceIdFromPath(`/v1/workspaces/${WS_ID}`)).toBe(WS_ID);
    expect(workspaceIdFromPath(`/v1/workspaces/${WS_ID}/members`)).toBe(WS_ID);
    expect(workspaceIdFromPath("/v1/workspaces")).toBeNull();
    expect(workspaceIdFromPath("/v1/monitors/x")).toBeNull();
  });
});

describe("API token management routes", () => {
  it("creates a token once, stores only its hash, and audits without secrets", async () => {
    const h = createHarness();
    const res = await h.app.request("/v1/api-tokens", {
      method: "POST",
      headers: { ...bearer(await jwt()), "content-type": "application/json" },
      body: JSON.stringify({ name: "CI deploy", preset: "read_only", workspaceId: WS_ID, expiresInDays: 30 }),
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { token: string; item: ApiTokenDto };
    expect(body.token.startsWith("sg_pat_")).toBe(true);
    expect(body.item.name).toBe("CI deploy");
    expect(body.item.workspaceId).toBe(WS_ID);
    expect(body.item.tokenPrefix).toBe(apiTokenPrefixFor(body.token));
    expect(body.item.scopes).toContain("monitors:read");
    expect(body.item.active).toBe(true);
    expect(typeof body.item.expiresAt).toBe("string");
    expect(JSON.stringify(body)).not.toContain(hashApiToken(body.token));
    expect((body as unknown as Record<string, unknown>).tokenHash).toBeUndefined();

    const stored = [...h.tokens.values()][0]!;
    expect(stored.tokenHash).toBe(hashApiToken(body.token));
    expect(stored.tokenPrefix).not.toBe(body.token);
    expect(h.raw.createApiToken).toHaveBeenCalledWith(
      expect.objectContaining({ tokenHash: hashApiToken(body.token), scopes: body.item.scopes }),
    );
    expect(h.raw.createApiToken.mock.calls[0]![0]).not.toHaveProperty("token");

    const entry = h.auditInserts.at(-1)!;
    expect(entry.action).toBe("api_token.created");
    expect(entry.targetType).toBe("api_token");
    expect(entry.workspaceId).toBe(WS_ID);
    expect(JSON.stringify(entry)).not.toContain(body.token);
    expect(JSON.stringify(entry)).not.toContain(hashApiToken(body.token));
    expect(entry.metadata).toMatchObject({ name: "CI deploy", tokenPrefix: body.item.tokenPrefix });
  });

  it("supports explicit scopes, non-expiring tokens and multi-workspace pins; rejects unknown scopes/presets", async () => {
    const h = createHarness({ memberships: [{ workspaceId: WS_ID, role: "owner" }, { workspaceId: WS2_ID, role: "viewer" }] });
    const res = await h.app.request("/v1/api-tokens", {
      method: "POST",
      headers: { ...bearer(await jwt()), "content-type": "application/json" },
      body: JSON.stringify({ name: "custom", workspaceId: WS2_ID, scopes: ["monitors:write", "monitors:write"], expiresInDays: null }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string; item: ApiTokenDto };
    expect(body.item.scopes).toEqual(["monitors:write"]);
    expect(body.item.expiresAt).toBeNull();
    expect(body.item.workspaceId).toBe(WS2_ID);

    const expectCreateError = async (payload: Record<string, unknown>, status: number, error: string) => {
      const r = await h.app.request("/v1/api-tokens", {
        method: "POST",
        headers: { ...bearer(await jwt()), "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      expect(r.status).toBe(status);
      expect(await r.json()).toMatchObject({ error });
    };
    await expectCreateError({ name: "bad", scopes: ["nope:read"] }, 400, "unknown_scopes");
    await expectCreateError({ name: "bad", preset: "nope" }, 400, "unknown_preset");
    await expectCreateError({ name: "bad" }, 400, "invalid_body");
    await expectCreateError({ name: "", scopes: ["monitors:read"] }, 400, "invalid_body");
    await expectCreateError({ name: "bad", scopes: ["monitors:read"], expiresInDays: 0 }, 400, "invalid_body");
    const otherWs = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    await expectCreateError({ name: "bad", scopes: ["monitors:read"], workspaceId: otherWs }, 403, "not_a_member");
  });

  it("lists tokens without secrets and revokes idempotently with audit", async () => {
    const h = createHarness();
    const a = h.seedToken({ scopes: ["monitors:read"] });
    const b = h.seedToken({ scopes: ["statuspages:read"], revokedAt: new Date() });

    const listRes = await h.app.request("/v1/api-tokens", { headers: bearer(await jwt()) });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as Array<ApiTokenDto & { token?: string }>;
    expect(list).toHaveLength(2);
    expect(list.every((item) => !("tokenHash" in item) && !("token" in item))).toBe(true);
    expect(JSON.stringify(list)).not.toContain(a.raw);
    expect(list.find((item) => item.id === b.row.id)?.active).toBe(false);

    const revokeRes = await h.app.request(`/v1/api-tokens/${a.row.id}`, {
      method: "DELETE",
      headers: bearer(await jwt()),
    });
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toEqual({ revoked: true });
    expect(h.tokens.get(a.row.id)?.revokedAt).toBeInstanceOf(Date);
    expect(h.auditInserts.at(-1)).toMatchObject({
      action: "api_token.revoked",
      targetType: "api_token",
      targetId: a.row.id,
    });
    expect(JSON.stringify(h.auditInserts.at(-1))).not.toContain(a.raw);

    const auditCount = h.auditInserts.length;
    const revokeAgain = await h.app.request(`/v1/api-tokens/${a.row.id}`, {
      method: "DELETE",
      headers: bearer(await jwt()),
    });
    expect(revokeAgain.status).toBe(200);
    expect(h.auditInserts.length).toBe(auditCount);

    const missing = await h.app.request(`/v1/api-tokens/${randomUUID()}`, {
      method: "DELETE",
      headers: bearer(await jwt()),
    });
    expect(missing.status).toBe(404);
    const invalid = await h.app.request("/v1/api-tokens/not-a-uuid", {
      method: "DELETE",
      headers: bearer(await jwt()),
    });
    expect(invalid.status).toBe(400);
  });

  it("returns the scope catalog and blocks PATs from credential-management routes", async () => {
    const h = createHarness();
    const full = h.seedToken({
      scopes: ["account:read", "account:write", "monitors:read", "workspace:admin"],
    });
    const meta = await h.app.request("/v1/api-tokens/meta", { headers: bearer(full.raw) });
    expect(meta.status).toBe(200);
    const metaBody = (await meta.json()) as { scopes: Array<{ name: string }>; presets: Array<{ id: string }> };
    expect(metaBody.scopes.map((s) => s.name)).toEqual(
      expect.arrayContaining(["monitors:read", "monitors:write", "workspace:admin", "audit:read"]),
    );
    expect(metaBody.presets.map((p) => p.id)).toEqual(
      expect.arrayContaining(["read_only", "operator", "admin", "full"]),
    );

    for (const [method, path] of [
      ["GET", "/v1/api-tokens"],
      ["POST", "/v1/api-tokens"],
      ["DELETE", `/v1/api-tokens/${full.row.id}`],
      ["POST", "/v1/auth/password"],
      ["POST", "/v1/auth/2fa/setup"],
      ["GET", "/v1/auth/2fa/status"],
      ["GET", "/v1/auth/sessions"],
      ["POST", "/v1/auth/logout"],
    ] as const) {
      const res = await h.app.request(path, { method, headers: bearer(full.raw) });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: "session_required" });
    }
  });
});

describe("REST PAT middleware authorization", () => {
  it("authorizes reads, rejects missing write scopes with a clear 403, and updates lastUsedAt", async () => {
    const h = createHarness();
    const readOnly = h.seedToken({ scopes: ["monitors:read"] });

    const listRes = await h.app.request("/v1/monitors", { headers: bearer(readOnly.raw) });
    expect(listRes.status).toBe(200);
    expect(h.raw.listMonitors).toHaveBeenCalledWith(WS_ID);
    expect(h.raw.touchApiToken).toHaveBeenCalledWith(readOnly.row.id, null);

    const postRes = await h.app.request("/v1/monitors", {
      method: "POST",
      headers: { ...bearer(readOnly.raw), "content-type": "application/json" },
      body: JSON.stringify({ name: "new", type: "http", target: "https://example.com" }),
    });
    expect(postRes.status).toBe(403);
    expect(await postRes.json()).toMatchObject({
      error: "insufficient_scope",
      requiredScopes: ["monitors:write"],
      missingScopes: ["monitors:write"],
    });
    expect(h.raw.insertMonitor).not.toHaveBeenCalled();

    const missing = await h.app.request("/v1/auth/me", { headers: bearer(readOnly.raw) });
    expect(missing.status).toBe(403);
    expect(await missing.json()).toMatchObject({ error: "insufficient_scope", requiredScopes: ["account:read"] });
  });

  it("lets write imply read and intersects token scopes with the workspace role", async () => {
    const owner = createHarness();
    const writer = owner.seedToken({ scopes: ["monitors:write"] });
    const getRes = await owner.app.request("/v1/monitors", { headers: bearer(writer.raw) });
    expect(getRes.status).toBe(200);
    const postRes = await owner.app.request("/v1/monitors", {
      method: "POST",
      headers: { ...bearer(writer.raw), "content-type": "application/json" },
      body: JSON.stringify({ name: "new", type: "http", target: "https://example.com" }),
    });
    expect(postRes.status).toBe(201);
    expect(await postRes.json()).toMatchObject({ name: "new" });
    expect(owner.auditInserts.at(-1)).toMatchObject({ action: "monitor.created", userId: USER_ID });
    const deleteRes = await owner.app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "DELETE",
      headers: bearer(writer.raw),
    });
    expect(deleteRes.status).toBe(200);

    // same scopes, viewer role → writes blocked by the role
    const viewer = createHarness({ memberships: [{ workspaceId: WS_ID, role: "viewer" }] });
    const viewerToken = viewer.seedToken({ scopes: ["monitors:read", "monitors:write"] });
    expect((await viewer.app.request("/v1/monitors", { headers: bearer(viewerToken.raw) })).status).toBe(200);
    const viewerPost = await viewer.app.request("/v1/monitors", {
      method: "POST",
      headers: { ...bearer(viewerToken.raw), "content-type": "application/json" },
      body: JSON.stringify({ name: "new", type: "http", target: "https://example.com" }),
    });
    expect(viewerPost.status).toBe(403);
    expect(await viewerPost.json()).toMatchObject({ error: "forbidden" });

    // workspace:admin scope still needs an admin/owner role
    const member = createHarness({ memberships: [{ workspaceId: WS_ID, role: "member" }] });
    const memberToken = member.seedToken({ scopes: ["workspace:admin", "workspace:read"] });
    const denied = await member.app.request(`/v1/workspaces/${WS_ID}`, {
      method: "PATCH",
      headers: { ...bearer(memberToken.raw), "content-type": "application/json" },
      body: JSON.stringify({ name: "Renamed" }),
    });
    expect(denied.status).toBe(403);
    expect(member.raw.updateWorkspace).not.toHaveBeenCalled();

    const admin = createHarness({ memberships: [{ workspaceId: WS_ID, role: "admin" }] });
    const adminToken = admin.seedToken({ scopes: ["workspace:admin"] });
    const ok = await admin.app.request(`/v1/workspaces/${WS_ID}`, {
      method: "PATCH",
      headers: { ...bearer(adminToken.raw), "content-type": "application/json" },
      body: JSON.stringify({ name: "Renamed" }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ name: "Renamed" });
  });

  it("hides push tokens from read-only PATs but returns them to write-capable PATs", async () => {
    const h = createHarness();
    h.setMonitor(makeMonitor({ type: "push", target: "", pushToken: PUSH_TOKEN }));
    const reader = h.seedToken({ scopes: ["monitors:read"] });
    const readRes = await h.app.request(`/v1/monitors/${MONITOR_ID}`, { headers: bearer(reader.raw) });
    expect(readRes.status).toBe(200);
    expect(((await readRes.json()) as { pushToken: string | null }).pushToken).toBeNull();

    const writer = h.seedToken({ scopes: ["monitors:write"] });
    const writeRes = await h.app.request(`/v1/monitors/${MONITOR_ID}`, { headers: bearer(writer.raw) });
    expect(writeRes.status).toBe(200);
    expect(((await writeRes.json()) as { pushToken: string | null }).pushToken).toBe(PUSH_TOKEN);

    // JWT sessions keep their existing behavior
    h.setMonitor(makeMonitor({ type: "push", target: "", pushToken: PUSH_TOKEN }));
    const jwtRes = await h.app.request(`/v1/monitors/${MONITOR_ID}`, { headers: bearer(await jwt()) });
    expect(jwtRes.status).toBe(200);
    expect(((await jwtRes.json()) as { pushToken: string | null }).pushToken).toBe(PUSH_TOKEN);
  });

  it("supports account:read on /v1/auth/me", async () => {
    const h = createHarness();
    const token = h.seedToken({ scopes: ["account:read"] });
    const res = await h.app.request("/v1/auth/me", { headers: bearer(token.raw) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: USER_ID, workspaceId: WS_ID, role: "owner" });
  });

  it("enforces the workspace pin on header, default resolution and workspace paths", async () => {
    const h = createHarness({
      memberships: [
        { workspaceId: WS_ID, role: "owner" },
        { workspaceId: WS2_ID, role: "admin" },
      ],
    });
    const pinned = h.seedToken({
      workspaceId: WS2_ID,
      scopes: ["account:read", "monitors:read", "workspace:read", "workspace:admin"],
    });

    // no header → pinned workspace (not the first membership)
    const listRes = await h.app.request("/v1/monitors", { headers: bearer(pinned.raw) });
    expect(listRes.status).toBe(200);
    expect(h.raw.listMonitors).toHaveBeenCalledWith(WS2_ID);
    const me = (await (await h.app.request("/v1/auth/me", { headers: bearer(pinned.raw) })).json()) as {
      workspaceId: string;
      role: string;
    };
    expect(me).toMatchObject({ workspaceId: WS2_ID, role: "admin" });

    // matching header works; mismatched header is forbidden
    expect(
      (await h.app.request("/v1/monitors", { headers: { ...bearer(pinned.raw), "x-workspace-id": WS2_ID } })).status,
    ).toBe(200);
    const mismatch = await h.app.request("/v1/monitors", {
      headers: { ...bearer(pinned.raw), "x-workspace-id": WS_ID },
    });
    expect(mismatch.status).toBe(403);
    expect(await mismatch.json()).toMatchObject({ error: "workspace_forbidden" });

    // workspace list is filtered to the pinned workspace
    const wsList = (await (await h.app.request("/v1/workspaces", { headers: bearer(pinned.raw) })).json()) as Array<{
      workspace: { id: string };
    }>;
    expect(wsList.map((w) => w.workspace.id)).toEqual([WS2_ID]);

    // path workspace ids are checked too
    const wrongPath = await h.app.request(`/v1/workspaces/${WS_ID}/members`, { headers: bearer(pinned.raw) });
    expect(wrongPath.status).toBe(403);
    expect(await wrongPath.json()).toMatchObject({ error: "workspace_forbidden" });
    const rightPath = await h.app.request(`/v1/workspaces/${WS2_ID}/members`, { headers: bearer(pinned.raw) });
    expect(rightPath.status).toBe(200);

    // pinned token cannot create another workspace or accept an invite elsewhere
    const createWs = await h.app.request("/v1/workspaces", {
      method: "POST",
      headers: { ...bearer(pinned.raw), "content-type": "application/json" },
      body: JSON.stringify({ name: "Elsewhere" }),
    });
    expect(createWs.status).toBe(403);
    expect(await createWs.json()).toMatchObject({ error: "workspace_forbidden" });

    // losing membership in the pinned workspace denies the token
    h.members.delete(`${WS2_ID}:${USER_ID}`);
    const gone = await h.app.request("/v1/monitors", { headers: bearer(pinned.raw) });
    expect(gone.status).toBe(403);
    expect(await gone.json()).toMatchObject({ error: "forbidden" });
  });

  it("resolves unpinned tokens from x-workspace-id or the first workspace as usual", async () => {
    const h = createHarness({
      memberships: [
        { workspaceId: WS_ID, role: "owner" },
        { workspaceId: WS2_ID, role: "viewer" },
      ],
    });
    const token = h.seedToken({ scopes: ["monitors:read"] });
    await h.app.request("/v1/monitors", { headers: bearer(token.raw) });
    expect(h.raw.listMonitors).toHaveBeenCalledWith(WS_ID);

    const res = await h.app.request("/v1/monitors", {
      headers: { ...bearer(token.raw), "x-workspace-id": WS2_ID },
    });
    expect(res.status).toBe(200);
    expect(h.raw.listMonitors).toHaveBeenLastCalledWith(WS2_ID);

    const otherWs = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    h.workspaces.set(otherWs, workspace(otherWs, "Other"));
    const notMember = await h.app.request("/v1/monitors", {
      headers: { ...bearer(token.raw), "x-workspace-id": otherWs },
    });
    expect(notMember.status).toBe(403);
    expect(await notMember.json()).toMatchObject({ error: "not_a_member" });
  });

  it("returns 401 for expired, revoked, unknown and missing credentials; cookies are ignored", async () => {
    const h = createHarness();
    const expired = h.seedToken({ scopes: ["monitors:read"], expiresAt: new Date(Date.now() - 1000) });
    const revoked = h.seedToken({ scopes: ["monitors:read"], revokedAt: new Date() });
    const unknown = "sg_pat_" + "a".repeat(43);

    for (const token of [expired.raw, revoked.raw, unknown]) {
      const res = await h.app.request("/v1/monitors", { headers: bearer(token) });
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: "invalid_token" });
      expect(res.headers.get("www-authenticate")).toContain("Bearer");
    }
    expect(h.raw.touchApiToken).not.toHaveBeenCalled();

    const noAuth = await h.app.request("/v1/monitors", {
      headers: { cookie: "mos_session=some-cookie-value" },
    });
    expect(noAuth.status).toBe(401);
    expect(await noAuth.json()).toMatchObject({ error: "unauthorized" });

    const garbage = await h.app.request("/v1/monitors", { headers: bearer("garbage") });
    expect(garbage.status).toBe(401);
    expect(await garbage.json()).toMatchObject({ error: "unauthorized" });

    // Bearer auth still works when unrelated cookies are present.
    const valid = h.seedToken({ scopes: ["monitors:read"] });
    const withCookie = await h.app.request("/v1/monitors", {
      headers: { ...bearer(valid.raw), cookie: "mos_session=whatever; other=1" },
    });
    expect(withCookie.status).toBe(200);
  });

  it("does not update lastUsedAt more often than every 5 minutes", async () => {
    const h = createHarness();
    const recent = h.seedToken({ scopes: ["monitors:read"], lastUsedAt: new Date() });
    await h.app.request("/v1/monitors", { headers: bearer(recent.raw) });
    expect(h.raw.touchApiToken).not.toHaveBeenCalled();

    const stale = h.seedToken({
      scopes: ["monitors:read"],
      lastUsedAt: new Date(Date.now() - 10 * 60_000),
    });
    await h.app.request("/v1/monitors", {
      headers: { ...bearer(stale.raw), "x-forwarded-for": "203.0.113.5, 10.0.0.1" },
    });
    expect(h.raw.touchApiToken).toHaveBeenCalledWith(stale.row.id, "203.0.113.5");
  });

  it("keeps public endpoints accessless and denies unmapped routes to PATs", async () => {
    const h = createHarness();
    expect((await h.app.request("/health")).status).toBe(200);
    expect((await h.app.request("/v1/public/status-pages/unknown")).status).toBe(404);
    expect((await h.app.request("/v1/public/domains/unknown.example")).status).toBe(404);
    expect((await h.app.request(`/v1/push/${PUSH_TOKEN}`)).status).toBe(404);

    const token = h.seedToken({ scopes: ["monitors:read"] });
    const unmapped = await h.app.request("/v1/unknown", { headers: bearer(token.raw) });
    expect(unmapped.status).toBe(403);
    expect(await unmapped.json()).toMatchObject({ error: "forbidden" });
  });
});

describe("MCP redaction protects REST PATs", () => {
  it("redacts token-shaped strings and token fields from MCP outputs and audit", () => {
    const raw = generateApiToken();
    const output = redactSecretsDeep({
      note: `use ${raw} here`,
      nested: [raw],
      apiToken: "anything",
      tokenHash: "abc",
      safe: "hello",
    }) as Record<string, unknown>;
    expect(JSON.stringify(output)).not.toContain(raw);
    expect(JSON.stringify(output)).toContain("[redacted]");
    expect(output.apiToken).toBe("[redacted]");
    expect(output.tokenHash).toBe("[redacted]");
    expect(output.safe).toBe("hello");

    const audit = redactAuditValue({
      header: `Bearer ${raw}`,
      token: "secret",
      nested: { value: raw },
    });
    expect(JSON.stringify(audit)).not.toContain(raw);
    expect(JSON.stringify(audit)).toContain("[redacted]");
  });

  it("has no PAT credentials in audit metadata of token creation", async () => {
    const h = createHarness();
    const res = await h.app.request("/v1/api-tokens", {
      method: "POST",
      headers: { ...bearer(await jwt()), "content-type": "application/json" },
      body: JSON.stringify({ name: "audit-check", scopes: ["monitors:read"] }),
    });
    const body = (await res.json()) as { token: string };
    const serialized = JSON.stringify(h.auditInserts);
    expect(serialized).not.toContain(body.token);
    expect(serialized).not.toContain(hashApiToken(body.token));
  });
});
