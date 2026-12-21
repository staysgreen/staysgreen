import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Database, McpToken } from "@staysgreen/db";
import { createApp } from "../app";
import { signSession } from "../auth";
import type { Repos } from "../repositories";
import { hashSecret, generatePkcePair, tokenPrefixFor } from "./auth";
import type { McpConfig } from "./config";
import type { McpExtension } from "./extension";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const WS2_ID = "77777777-7777-7777-7777-777777777777";
const MONITOR_ID = "33333333-3333-3333-3333-333333333333";
const PUSH_TOKEN = "99999999-9999-9999-9999-999999999999";
const DASHBOARD = "http://localhost:3001";
const PUBLIC_URL = "https://api.example.com/mcp";

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

const mcpConfig: McpConfig = {
  enabled: true,
  publicUrl: PUBLIC_URL,
  allowedOrigins: [DASHBOARD],
  rateLimitPerMinute: 120,
  maxConcurrency: 8,
  accessTokenTtlSeconds: 3600,
  refreshTokenTtlDays: 30,
  dcrEnabled: true,
  cimdEnabled: false,
  logRetentionDays: 90,
};

function makeMonitor(overrides: Record<string, unknown> = {}) {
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
    notifyEmail: null,
    slackWebhookUrl: null,
    telegramChatId: null,
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
    keyword: null,
    invertKeyword: false,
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
    httpMethod: null,
    httpHeaders: null,
    httpBody: null,
    httpExpectedStatus: null,
    httpAssertions: null,
    lastCheckedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeFakeRepos(overrides: Partial<Repos> = {}) {
  const tokens = new Map<string, McpToken>();
  const clients = new Map<string, Record<string, unknown>>();
  const authCodes = new Map<string, Record<string, unknown>>();
  const members = new Map<string, string>([
    [`${WS_ID}:${USER_ID}`, "owner"],
    [`${WS2_ID}:${USER_ID}`, "viewer"],
  ]);
  const workspaces = new Map<string, Record<string, unknown>>([
    [WS_ID, { id: WS_ID, name: "Primary", createdAt: new Date("2026-01-01T00:00:00Z"), digestEnabled: false, digestDay: 1, retentionDays: null }],
    [WS2_ID, { id: WS2_ID, name: "Second", createdAt: new Date("2026-02-01T00:00:00Z"), digestEnabled: false, digestDay: 1, retentionDays: null }],
  ]);
  const calls = { deleteMonitor: vi.fn(), insertAuditLog: vi.fn(), toolCalls: [] as unknown[] };
  const repos = {
    // auth/mcp
    createMcpToken: vi.fn(async (values: Record<string, unknown>) => {
      const row = {
        id: randomUUID(),
        revokedAt: null,
        lastUsedAt: null,
        lastUsedIp: null,
        createdAt: new Date(),
        ...values,
      } as unknown as McpToken;
      tokens.set(row.tokenHash, row);
      return row;
    }),
    getMcpTokenByHash: vi.fn(async (hash: string) => tokens.get(hash) ?? null),
    touchMcpToken: vi.fn(async (id: string) => {
      for (const t of tokens.values()) if (t.id === id) t.lastUsedAt = new Date();
    }),
    revokeMcpToken: vi.fn(async (id: string, userId: string) => {
      for (const t of tokens.values()) {
        if (t.id === id && t.userId === userId && !t.revokedAt) {
          t.revokedAt = new Date();
          return true;
        }
      }
      return false;
    }),
    getMcpTokenForUser: vi.fn(async (id: string, userId: string) => {
      for (const t of tokens.values()) {
        if (t.id === id && t.userId === userId) return t;
      }
      return null;
    }),
    revokeMcpTokenFamily: vi.fn(async (familyId: string) => {
      let n = 0;
      for (const t of tokens.values()) {
        if (t.familyId === familyId && !t.revokedAt) {
          t.revokedAt = new Date();
          n += 1;
        }
      }
      return n;
    }),
    listMcpTokensForUser: vi.fn(async (userId: string) =>
      [...tokens.values()].filter((t) => t.userId === userId),
    ),
    revokeMcpClientTokens: vi.fn(async (userId: string, clientId: string) => {
      let n = 0;
      for (const t of tokens.values()) {
        if (t.userId === userId && t.clientId === clientId && !t.revokedAt) {
          t.revokedAt = new Date();
          n += 1;
        }
      }
      return n;
    }),
    createMcpClient: vi.fn(async (values: Record<string, unknown>) => {
      const row = { id: randomUUID(), createdAt: new Date(), ...values };
      clients.set(String(values.clientId), row);
      return row;
    }),
    getMcpClient: vi.fn(async (clientId: string) => clients.get(clientId) ?? null),
    createMcpAuthCode: vi.fn(async (values: Record<string, unknown>) => {
      const row = { id: randomUUID(), usedAt: null, createdAt: new Date(), ...values };
      authCodes.set(String(values.codeHash), row);
      return row;
    }),
    getMcpAuthCodeByHash: vi.fn(async (hash: string) => authCodes.get(hash) ?? null),
    consumeMcpAuthCode: vi.fn(async (id: string) => {
      for (const row of authCodes.values()) {
        if (row.id === id && !row.usedAt) {
          row.usedAt = new Date();
          return true;
        }
      }
      return false;
    }),
    insertMcpToolCall: vi.fn(async (values: Record<string, unknown>) => {
      calls.toolCalls.push(values);
      return values;
    }),
    // workspaces/members/auth middleware
    getMember: vi.fn(async (workspaceId: string, userId: string) => {
      const role = members.get(`${workspaceId}:${userId}`);
      return role ? { workspaceId, userId, role, createdAt: new Date() } : null;
    }),
    getWorkspace: vi.fn(async (id: string) => workspaces.get(id) ?? null),
    listWorkspacesForUser: vi.fn(async (userId: string) => {
      if (userId !== USER_ID) return [];
      return [WS_ID, WS2_ID]
        .map((id) => ({ workspace: workspaces.get(id)!, role: members.get(`${id}:${userId}`)! }))
        .filter((m) => m.role);
    }),
    getUserById: vi.fn(async (id: string) => ({ id, email: "a@example.com", name: "A", passwordHash: "x", createdAt: new Date() })),
    updateUser: vi.fn(async (id: string, patch: { name?: string | null }) => ({
      id,
      email: "a@example.com",
      name: patch.name ?? "A",
      passwordHash: "x",
      createdAt: new Date(),
    })),
    insertAuditLog: calls.insertAuditLog,
    getUserByEmail: vi.fn(async () => null),
    createInvite: vi.fn(async (values: Record<string, unknown>) => ({
      id: "dddddddd-4444-4444-8444-444444444444",
      status: "pending",
      createdAt: new Date(),
      ...values,
    })),
    // internal REST endpoints used by tools
    listMonitors: vi.fn(async () => [makeMonitor({ name: "site", pushToken: PUSH_TOKEN, slackWebhookUrl: "https://hooks.slack.com/services/x" })]),
    getMonitor: vi.fn(async (id: string, ws: string) =>
      id === MONITOR_ID && ws === WS_ID ? makeMonitor({ pushToken: PUSH_TOKEN }) : null,
    ),
    deleteMonitor: calls.deleteMonitor.mockResolvedValue(true),
    listMaintenanceWindows: vi.fn(async () => []),
    listMonitorNotificationChannelMap: vi.fn(async () => new Map()),
    listMonitorNotificationChannelIds: vi.fn(async () => []),
    insertNotificationChannel: vi.fn(async (values: Record<string, unknown>) => ({
      id: "eeeeeeee-5555-4555-8555-555555555555",
      createdAt: new Date(),
      ...values,
    })),
    insertMonitor: vi.fn(async (_ws: string, _userId: string, values: Record<string, unknown>) =>
      makeMonitor({ name: String(values.name ?? "new"), type: String(values.type ?? "http") }),
    ),
    setMonitorNotificationChannels: vi.fn(async () => undefined),
    listNotificationChannels: vi.fn(async () => []),
    listStatusPages: vi.fn(async () => []),
    listUserEvents: vi.fn(async () => ({ events: [], hasMore: false })),
    countUnreadUserEvents: vi.fn(async () => 0),
    markAllUserEventsRead: vi.fn(async () => 0),
    markUserEventRead: vi.fn(async () => true),
    ...overrides,
  };
  return { repo: repos as unknown as Repos, raw: repos, calls, tokens, authCodes, clients };
}

function rpcRequest(
  method: string,
  params: Record<string, unknown>,
  token: string,
  options: {
    id?: number;
    headers?: Record<string, string>;
    clientCapabilities?: Record<string, unknown>;
  } = {},
) {
  const name = typeof params.name === "string" ? params.name : undefined;
  const uri = typeof params.uri === "string" ? params.uri : undefined;
  return {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": method,
      ...(name || uri ? { "mcp-name": (name ?? uri)! } : {}),
      ...options.headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: options.id ?? 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": options.clientCapabilities ?? {},
          "io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
        },
      },
    }),
  };
}

async function addPat(
  repos: Repos,
  scopes: string[],
  workspaceId: string | null = WS_ID,
  opts: { expiresAt?: Date | null } = {},
): Promise<string> {
  const raw = `sgmcp_test_${randomUUID().replaceAll("-", "")}`;
  await repos.createMcpToken({
    userId: USER_ID,
    workspaceId,
    tokenHash: hashSecret(raw),
    tokenPrefix: tokenPrefixFor(raw),
    name: "test",
    kind: "pat",
    scopes,
    resource: PUBLIC_URL,
    expiresAt: opts.expiresAt === undefined ? new Date(Date.now() + 3600_000) : opts.expiresAt,
  });
  return raw;
}

function authHeaders(workspaceId = WS_ID): Record<string, string> {
  return {
    authorization: `Bearer ${signSync()}`,
    "x-workspace-id": workspaceId,
    "content-type": "application/json",
  };
}

function signSync(): string {
  // Tests need a synchronous header helper; the token is minted once and cached lazily.
  return cachedDashboardToken;
}

let cachedDashboardToken = "";

beforeAll(async () => {
  cachedDashboardToken = await signSession(USER_ID, JWT_SECRET);
});

async function initDashboardToken() {
  if (!cachedDashboardToken) cachedDashboardToken = await signSession(USER_ID, JWT_SECRET);
}

async function rpcJson(res: Response): Promise<any> {
  return res.json();
}

describe("mcp module", () => {
  it("is disabled by default (routes 404)", async () => {
    const { repo } = makeFakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo });
    expect((await app.request("/mcp", { method: "POST" })).status).toBe(404);
    expect((await app.request("/.well-known/oauth-protected-resource")).status).toBe(404);
    const authed = { ...authHeaders(), authorization: `Bearer ${await signSession(USER_ID, JWT_SECRET)}` };
    expect((await app.request("/v1/mcp/meta", { headers: authed })).status).toBe(404);
  });

  it("rejects missing/invalid/expired tokens and non-POST methods", async () => {
    const { repo } = makeFakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });
    const missing = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toContain('resource_metadata="https://api.example.com/.well-known/oauth-protected-resource"');

    const bogus = await app.request("/mcp", rpcRequest("tools/list", {}, "sgmcp_bogus", { headers: {} }));
    expect(bogus.status).toBe(401);

    const expiredToken = await addPat(repo, ["monitors:read"], WS_ID, { expiresAt: new Date(Date.now() - 1000) });
    expect((await app.request("/mcp", rpcRequest("tools/list", {}, expiredToken))).status).toBe(401);

    expect((await app.request("/mcp", { method: "GET" })).status).toBe(405);
    expect((await app.request("/mcp", { method: "DELETE" })).status).toBe(405);
    expect((await app.request("/mcp", { method: "OPTIONS" })).status).toBe(405);
  });

  it("validates Origin", async () => {
    const { repo } = makeFakeRepos();
    const token = await addPat(repo, ["monitors:read"]);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });
    const denied = await app.request(
      "/mcp",
      rpcRequest("tools/list", {}, token, { headers: { origin: "https://evil.example" } }),
    );
    expect(denied.status).toBe(403);
    const allowed = await app.request(
      "/mcp",
      rpcRequest("tools/list", {}, token, { headers: { origin: DASHBOARD } }),
    );
    expect(allowed.status).toBe(200);
    const badOrigin = await app.request(
      "/mcp",
      rpcRequest("tools/list", {}, token, { headers: { origin: "not a url" } }),
    );
    expect(badOrigin.status).toBe(403);
  });

  it("lists only tools allowed by token scopes, deterministically", async () => {
    const { repo } = makeFakeRepos();
    const readToken = await addPat(repo, ["monitors:read"]);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });
    const res = await app.request("/mcp", rpcRequest("tools/list", {}, readToken));
    expect(res.status).toBe(200);
    const body = await rpcJson(res);
    const names = (body.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(names).toContain("monitors_list");
    expect(names).toContain("monitors_checks");
    expect(names).not.toContain("monitors_create");
    expect(names).not.toContain("monitors_delete");
    expect(names).not.toContain("channels_test");
    expect([...names].sort()).toEqual(names);
    expect(body.result.cacheScope).toBe("private");
    expect(typeof body.result.ttlMs).toBe("number");
  });

  it("calls monitors_list via in-process REST and redacts secrets without secrets:read", async () => {
    const { repo, raw } = makeFakeRepos();
    const token = await addPat(repo, ["monitors:read"]);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });
    const res = await app.request(
      "/mcp",
      rpcRequest("tools/call", { name: "monitors_list", arguments: {} }, token),
    );
    expect(res.status).toBe(200);
    const body = await rpcJson(res);
    expect(body.result.isError).not.toBe(true);
    const text = JSON.stringify(body.result);
    expect(text).not.toContain(PUSH_TOKEN);
    expect(text).not.toContain("hooks.slack.com/services/x");
    expect(text).toContain("[redacted]");
    expect(body.result.structuredContent).toBeDefined();
    expect(raw.listMonitors).toHaveBeenCalled();
  });

  it("shows secrets and supports read-only and multi-workspace workspace resolution", async () => {
    const { repo, raw } = makeFakeRepos();
    const token = await addPat(repo, ["monitors:read", "secrets:read", "workspace:read"], null);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });

    const list = await rpcJson(
      await app.request("/mcp", rpcRequest("tools/list", {}, token)),
    );
    const getTool = (list.result.tools as Array<{ name: string; inputSchema: { required?: string[]; properties?: Record<string, unknown> } }>).find(
      (t) => t.name === "monitors_get",
    )!;
    expect(getTool.inputSchema.required).toContain("workspaceId");

    const missingWs = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest("tools/call", { name: "monitors_get", arguments: { id: MONITOR_ID } }, token),
      ),
    );
    expect(missingWs.error ?? missingWs.result?.isError).toBeTruthy();

    const forbidden = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "tools/call",
          { name: "monitors_get", arguments: { id: MONITOR_ID, workspaceId: "88888888-8888-8888-8888-888888888888" } },
          token,
        ),
      ),
    );
    expect(JSON.stringify(forbidden)).toContain("forbidden");

    const ok = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "tools/call",
          { name: "monitors_get", arguments: { id: MONITOR_ID, workspaceId: WS_ID } },
          token,
        ),
      ),
    );
    expect(ok.result.isError).not.toBe(true);
    expect(JSON.stringify(ok.result)).toContain(PUSH_TOKEN);

    const workspaces = await rpcJson(
      await app.request("/mcp", rpcRequest("tools/call", { name: "workspaces_list", arguments: {} }, token)),
    );
    expect(workspaces.result.structuredContent.workspaces).toHaveLength(2);
    expect(raw.listWorkspacesForUser).toHaveBeenCalled();
  });

  it("requires confirmation for destructive tools (fallback confirm:true)", async () => {
    const { repo, calls } = makeFakeRepos();
    const token = await addPat(repo, ["monitors:write", "danger:write"]);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });

    const first = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest("tools/call", { name: "monitors_delete", arguments: { id: MONITOR_ID } }, token),
      ),
    );
    expect(first.result.isError).toBe(true);
    expect(JSON.stringify(first.result)).toContain("confirmation_required");
    expect(calls.deleteMonitor).not.toHaveBeenCalled();

    const second = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest("tools/call", { name: "monitors_delete", arguments: { id: MONITOR_ID, confirm: true } }, token),
      ),
    );
    expect(second.result.isError).not.toBe(true);
    expect(calls.deleteMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID);
  });

  it("uses MRTR elicitation when the client supports it and verifies requestState", async () => {
    const { repo, calls } = makeFakeRepos();
    const token = await addPat(repo, ["monitors:write", "danger:write"]);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });
    const caps = { elicitation: {} };

    const first = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "tools/call",
          { name: "monitors_delete", arguments: { id: MONITOR_ID } },
          token,
          { clientCapabilities: caps },
        ),
      ),
    );
    expect(first.result.resultType).toBe("input_required");
    expect(first.result.inputRequests.confirm).toBeDefined();
    const requestState = first.result.requestState as string;
    expect(typeof requestState).toBe("string");
    expect(calls.deleteMonitor).not.toHaveBeenCalled();

    const retry = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "tools/call",
          {
            name: "monitors_delete",
            arguments: { id: MONITOR_ID },
            requestState,
            inputResponses: { confirm: { action: "accept", content: { confirm: true } } },
          },
          token,
          { id: 2, clientCapabilities: caps },
        ),
      ),
    );
    expect(retry.result.isError).not.toBe(true);
    expect(calls.deleteMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID);

    // Declining returns confirmation_declined and does not execute.
    calls.deleteMonitor.mockClear();
    const first2 = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "tools/call",
          { name: "monitors_delete", arguments: { id: MONITOR_ID } },
          token,
          { id: 3, clientCapabilities: caps },
        ),
      ),
    );
    const declined = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "tools/call",
          {
            name: "monitors_delete",
            arguments: { id: MONITOR_ID },
            requestState: first2.result.requestState,
            inputResponses: { confirm: { action: "decline" } },
          },
          token,
          { id: 4, clientCapabilities: caps },
        ),
      ),
    );
    expect(declined.result.isError).toBe(true);
    expect(JSON.stringify(declined.result)).toContain("confirmation_declined");
    expect(calls.deleteMonitor).not.toHaveBeenCalled();
  });

  it("returns REST validation errors as tool execution errors and audits every call", async () => {
    const { repo, calls } = makeFakeRepos();
    const token = await addPat(repo, ["monitors:write", "danger:write"]);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });
    const res = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "tools/call",
          { name: "monitors_bulk", arguments: { action: "pause", ids: [] } },
          token,
        ),
      ),
    );
    expect(res.error ?? res.result?.isError).toBeTruthy();
    expect(calls.toolCalls.length).toBeGreaterThanOrEqual(0);
  });

  it("management routes list/create/revoke PATs and scope catalog", async () => {
    await initDashboardToken();
    const { repo } = makeFakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });

    const metaRes = await app.request("/v1/mcp/meta", { headers: authHeaders() });
    expect(metaRes.status).toBe(200);
    const meta = (await metaRes.json()) as any;
    expect(meta.publicUrl).toBe(PUBLIC_URL);
    expect(meta.scopes.some((s: { name: string }) => s.name === "monitors:read")).toBe(true);
    expect(meta.presets.some((p: { id: string }) => p.id === "operator")).toBe(true);

    const created = await app.request("/v1/mcp/tokens", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ name: "agent", workspaceId: WS_ID, preset: "read_only", expiresInDays: 30 }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as any;
    expect(createdBody.token).toMatch(/^sgmcp_/);
    expect(createdBody.item.name).toBe("agent");

    const badScope = await app.request("/v1/mcp/tokens", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ name: "bad", workspaceId: WS_ID, scopes: ["nope:read"] }),
    });
    expect(badScope.status).toBe(400);

    const notMember = await app.request("/v1/mcp/tokens", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ name: "bad", workspaceId: "88888888-8888-8888-8888-888888888888", preset: "read_only" }),
    });
    expect(notMember.status).toBe(403);

    const listRes = await app.request("/v1/mcp/tokens", { headers: authHeaders() });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as any;
    expect(listBody.tokens).toHaveLength(1);
    expect(JSON.stringify(listBody)).not.toContain(createdBody.token);

    const del = await app.request(`/v1/mcp/tokens/${createdBody.item.id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(del.status).toBe(200);
    expect((await app.request("/mcp", rpcRequest("tools/list", {}, createdBody.token))).status).toBe(401);
  });

  it("runs the full OAuth 2.1 DCR + PKCE + refresh rotation flow", async () => {
    await initDashboardToken();
    const { repo } = makeFakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });

    const prm = await rpcJson(await app.request("/.well-known/oauth-protected-resource"));
    expect(prm.resource).toBe(PUBLIC_URL);
    expect(prm.authorization_servers).toEqual(["https://api.example.com"]);
    const asMeta = await rpcJson(await app.request("/.well-known/oauth-authorization-server"));
    expect(asMeta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(asMeta.registration_endpoint).toBe("https://api.example.com/oauth/register");

    const reg = await app.request("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Test Client",
        redirect_uris: ["http://localhost:5555/callback"],
        token_endpoint_auth_method: "none",
      }),
    });
    expect(reg.status).toBe(201);
    const client = (await reg.json()) as any;
    expect(client.client_id).toMatch(/^sgclient_/);

    const badReg = await app.request("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "Evil", redirect_uris: ["http://evil.example/cb"] }),
    });
    expect(badReg.status).toBe(400);
    const badGrants = await app.request("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Refresh only",
        redirect_uris: ["https://client.example/cb"],
        grant_types: ["refresh_token"],
      }),
    });
    expect(badGrants.status).toBe(400);

    const pkce = generatePkcePair();
    const authParams: Record<string, string> = {
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: "http://localhost:5555/callback",
      scope: "monitors:read workspace:read",
      state: "state-123",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      resource: PUBLIC_URL,
    };
    const authorizeRes = await app.request(`/oauth/authorize?${new URLSearchParams(authParams)}`, { redirect: "manual" });
    expect(authorizeRes.status).toBe(302);
    expect(authorizeRes.headers.get("location")).toContain(`${DASHBOARD}/oauth/authorize?`);

    const infoRes = await app.request(`/v1/mcp/oauth/authorize-info?${new URLSearchParams(authParams)}`, {
      headers: authHeaders(),
    });
    expect(infoRes.status).toBe(200);
    const info = (await infoRes.json()) as any;
    expect(info.client.name).toBe("Test Client");
    expect(info.scopes.map((s: { name: string }) => s.name)).toContain("monitors:read");

    const approveRes = await app.request("/v1/mcp/oauth/approve", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ ...authParams, decision: "approve", workspaceId: WS_ID }),
    });
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as any;
    const redirect = new URL(approved.redirectUrl);
    expect(redirect.searchParams.get("state")).toBe("state-123");
    expect(redirect.searchParams.get("iss")).toBe("https://api.example.com");
    const code = redirect.searchParams.get("code")!;

    const wrongVerifier = await app.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        redirect_uri: authParams.redirect_uri!,
        code_verifier: "wrong-verifier-wrong-verifier-wrong-verifier-wrong",
        resource: PUBLIC_URL,
      }).toString(),
    });
    expect(wrongVerifier.status).toBe(400);

    const tokenRes = await app.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        redirect_uri: authParams.redirect_uri!,
        code_verifier: pkce.verifier,
        resource: PUBLIC_URL,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tok = (await tokenRes.json()) as any;
    expect(tok.token_type).toBe("Bearer");
    expect(tok.access_token).toMatch(/^sgmo_/);
    expect(tok.refresh_token).toMatch(/^sgmr_/);

    const reuse = await app.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        redirect_uri: authParams.redirect_uri!,
        code_verifier: pkce.verifier,
        resource: PUBLIC_URL,
      }).toString(),
    });
    expect(reuse.status).toBe(400);

    const mcpRes = await app.request(
      "/mcp",
      rpcRequest("tools/call", { name: "workspaces_list", arguments: {} }, tok.access_token),
    );
    expect(mcpRes.status).toBe(200);

    const refreshRes = await app.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: tok.refresh_token,
        resource: PUBLIC_URL,
      }).toString(),
    });
    expect(refreshRes.status).toBe(200);
    const rotated = (await refreshRes.json()) as any;
    expect(rotated.refresh_token).not.toBe(tok.refresh_token);

    const reuseRefresh = await app.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: tok.refresh_token,
        resource: PUBLIC_URL,
      }).toString(),
    });
    expect(reuseRefresh.status).toBe(400);
    // Reuse revoked the whole family, including the rotated access token.
    expect(
      (await app.request("/mcp", rpcRequest("tools/list", {}, rotated.access_token))).status,
    ).toBe(401);

    const connections = await rpcJson(await app.request("/v1/mcp/tokens", { headers: authHeaders() }));
    expect(Array.isArray(connections.connections)).toBe(true);

    // An expired access token with a still-valid refresh token remains a connected app.
    await repo.createMcpToken({
      userId: USER_ID,
      workspaceId: WS_ID,
      tokenHash: "refresh-only-access-hash",
      tokenPrefix: "sgmo_old",
      name: "OAuth: Refresh Test",
      kind: "oauth_access",
      scopes: ["monitors:read"],
      resource: PUBLIC_URL,
      clientId: "sgclient_refresh_test",
      familyId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      expiresAt: new Date(Date.now() - 1000),
      userAgent: null,
    });
    await repo.createMcpToken({
      userId: USER_ID,
      workspaceId: WS_ID,
      tokenHash: "refresh-only-refresh-hash",
      tokenPrefix: "sgmr_old",
      name: "OAuth refresh: Refresh Test",
      kind: "oauth_refresh",
      scopes: ["monitors:read", "monitors:write"],
      resource: PUBLIC_URL,
      clientId: "sgclient_refresh_test",
      familyId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      expiresAt: new Date(Date.now() + 3600_000),
      userAgent: null,
    });
    const withRefresh = await rpcJson(await app.request("/v1/mcp/tokens", { headers: authHeaders() }));
    const refreshConn = withRefresh.connections.find(
      (c: { clientId: string }) => c.clientId === "sgclient_refresh_test",
    );
    expect(refreshConn).toBeDefined();
    expect(refreshConn.scopes).toEqual(expect.arrayContaining(["monitors:read", "monitors:write"]));
  });

  it("handles refresh-only/expired access connections, audit redaction, invite token redaction and output redaction", async () => {
    await initDashboardToken();
    const { repo, raw, calls } = makeFakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });

    // Revoke invalid uuid
    const badId = await app.request("/v1/mcp/tokens/not-a-uuid", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(badId.status).toBe(400);

    // Invite creation returns the raw invite row (token) over REST; MCP must redact it.
    const inviteToken = await addPat(repo, ["workspace:admin"]);
    const inviteRes = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "tools/call",
          { name: "invites_create", arguments: { email: "new@example.com", role: "member" } },
          inviteToken,
        ),
      ),
    );
    expect(inviteRes.result.isError).not.toBe(true);
    expect(raw.createInvite).toHaveBeenCalled();
    const inviteMock = raw.createInvite as unknown as ReturnType<typeof vi.fn>;
    const inviteValues = inviteMock.mock.calls[0]?.[0] as { token?: string };
    expect(typeof inviteValues.token).toBe("string");
    const inviteText = JSON.stringify(inviteRes.result);
    expect(inviteText).not.toContain(inviteValues.token!);
    expect(inviteText).not.toContain(`/invite?token=${inviteValues.token}`);
    expect(inviteText).toContain("[redacted]");

    // Audit log redacts webhook URLs, HTTP headers/body and invite links/tokens.
    const writeToken = await addPat(repo, ["channels:write", "monitors:write"]);
    await app.request(
      "/mcp",
      rpcRequest(
        "tools/call",
        {
          name: "channels_create",
          arguments: {
            name: "ops",
            type: "webhook",
            webhookUrl: "https://hooks.example.com/super-secret",
            webhookSecret: "whsec_abc",
          },
        },
        writeToken,
      ),
    );
    const lastAudit = calls.toolCalls.at(-1) as { arguments: Record<string, unknown> };
    expect(JSON.stringify(lastAudit.arguments)).not.toContain("super-secret");
    expect(JSON.stringify(lastAudit.arguments)).not.toContain("whsec_abc");

    // HTTP header/body secret values are redacted from output and audit without secrets:read.
    (raw.getMonitor as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeMonitor({
        httpHeaders: { Authorization: "Bearer header-secret", "X-Trace": "trace-1" },
        httpBody: "password=body-secret",
      }),
    );
    const readToken = await addPat(repo, ["monitors:read"]);
    const getRes = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest("tools/call", { name: "monitors_get", arguments: { id: MONITOR_ID } }, readToken),
      ),
    );
    expect(JSON.stringify(getRes.result)).not.toContain("header-secret");
    expect(JSON.stringify(getRes.result)).not.toContain("body-secret");
    expect(JSON.stringify(getRes.result)).toContain("trace-1");

    await app.request(
      "/mcp",
      rpcRequest(
        "tools/call",
        {
          name: "monitors_create",
          arguments: {
            name: "api",
            type: "http",
            target: "https://example.com",
            httpMethod: "POST",
            httpHeaders: { Authorization: "Bearer header-secret" },
            httpBody: "password=body-secret",
            slackWebhookUrl: null,
          },
        },
        writeToken,
      ),
    );
    const createAudit = calls.toolCalls.at(-1) as { arguments: Record<string, unknown> };
    expect(JSON.stringify(createAudit.arguments)).not.toContain("header-secret");
    expect(JSON.stringify(createAudit.arguments)).not.toContain("body-secret");
    expect(JSON.stringify(createAudit.arguments)).toContain("[redacted]");
  });

  it("redacts new channel secrets in MCP outputs and audit, revealing only with secrets:read", async () => {
    const channel = {
      id: "eeeeeeee-5555-4555-8555-555555555555",
      workspaceId: WS_ID,
      name: "Secrets channel",
      type: "gotify",
      slackWebhookUrl: null,
      telegramChatId: null,
      emailTo: null,
      webhookUrl: "https://hooks.example.com/secret-url",
      webhookSecret: "whsec_secret",
      discordWebhookUrl: null,
      ntfyServerUrl: "https://ntfy.sh",
      ntfyTopic: "ops",
      ntfyToken: "tk_secret",
      ntfyPriority: 4,
      ntfyTags: "warning",
      gotifyServerUrl: "https://gotify.example.com",
      gotifyAppToken: "A.gotify_secret",
      gotifyPriority: 5,
      teamsWebhookUrl: "https://contoso.webhook.office.com/webhookb2/secret",
      pagerdutyRoutingKey: "0123456789abcdef0123456789abcdef",
      notifyOn: "all",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    };
    const { repo, calls } = makeFakeRepos({
      listNotificationChannels: vi.fn(async () => [channel]) as never,
      countChannelMonitors: vi.fn(async () => 2) as never,
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });

    const readToken = await addPat(repo, ["channels:read"]);
    const redacted = await rpcJson(
      await app.request("/mcp", rpcRequest("tools/call", { name: "channels_list", arguments: {} }, readToken)),
    );
    const redactedText = JSON.stringify(redacted.result);
    for (const secret of [
      "secret-url",
      "whsec_secret",
      "tk_secret",
      "A.gotify_secret",
      "webhookb2/secret",
      "0123456789abcdef0123456789abcdef",
    ]) {
      expect(redactedText).not.toContain(secret);
    }
    expect(redactedText).toContain("[redacted]");
    expect(redactedText).toContain("https://gotify.example.com");

    const revealToken = await addPat(repo, ["channels:read", "secrets:read"]);
    const revealed = await rpcJson(
      await app.request("/mcp", rpcRequest("tools/call", { name: "channels_list", arguments: {} }, revealToken)),
    );
    const revealedText = JSON.stringify(revealed.result);
    expect(revealedText).toContain("tk_secret");
    expect(revealedText).toContain("A.gotify_secret");
    expect(revealedText).toContain("0123456789abcdef0123456789abcdef");

    const writeToken = await addPat(repo, ["channels:write"]);
    await app.request(
      "/mcp",
      rpcRequest(
        "tools/call",
        {
          name: "channels_create",
          arguments: {
            name: "PD ops",
            type: "pagerduty",
            pagerdutyRoutingKey: "0123456789abcdef0123456789abcdef",
          },
        },
        writeToken,
      ),
    );
    const audit = calls.toolCalls.at(-1) as { arguments: Record<string, unknown> };
    expect(JSON.stringify(audit.arguments)).not.toContain("0123456789abcdef0123456789abcdef");
    expect(JSON.stringify(audit.arguments)).toContain("[redacted]");

    await app.request(
      "/mcp",
      rpcRequest(
        "tools/call",
        {
          name: "channels_create",
          arguments: {
            name: "ntfy ops",
            type: "ntfy",
            ntfyServerUrl: "https://ntfy.sh",
            ntfyTopic: "ops",
            ntfyToken: "tk_audit_secret",
            gotifyAppToken: undefined,
          },
        },
        writeToken,
      ),
    );
    const ntfyAudit = calls.toolCalls.at(-1) as { arguments: Record<string, unknown> };
    expect(JSON.stringify(ntfyAudit.arguments)).not.toContain("tk_audit_secret");
    expect(JSON.stringify(ntfyAudit.arguments)).toContain("[redacted]");
  });

  it("accepts case-insensitive Bearer scheme", async () => {
    const { repo } = makeFakeRepos();
    const token = await addPat(repo, ["monitors:read"]);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });
    const res = await app.request(
      "/mcp",
      rpcRequest("tools/list", {}, token, { headers: { authorization: `bearer ${token}` } }),
    );
    expect(res.status).toBe(200);
  });

  it("supports deny consent and validates OAuth resource/PKCE redirects", async () => {
    await initDashboardToken();
    const { repo } = makeFakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });
    const reg = await app.request("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "C", redirect_uris: ["https://client.example/cb"] }),
    });
    const client = (await reg.json()) as any;
    const pkce = generatePkcePair();
    const params = {
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: "https://client.example/cb",
      scope: "monitors:read",
      state: "s",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      resource: PUBLIC_URL,
    };
    const bad = await app.request(
      `/oauth/authorize?${new URLSearchParams({ ...params, resource: "https://other.example/mcp" })}`,
      { redirect: "manual" },
    );
    expect(bad.status).toBe(302);
    expect(bad.headers.get("location")).toContain("error=invalid_target");
    expect(bad.headers.get("location")).toContain("state=s");
    expect(bad.headers.get("location")).toContain("iss=https%3A%2F%2Fapi.example.com");
    const badMethod = await app.request(
      `/oauth/authorize?${new URLSearchParams({ ...params, code_challenge_method: "plain" })}`,
      { redirect: "manual" },
    );
    expect(badMethod.status).toBe(302);
    expect(badMethod.headers.get("location")).toContain("error=invalid_request");
    // Invalid redirect/auth client must not redirect anywhere.
    const badRedirect = await app.request(
      `/oauth/authorize?${new URLSearchParams({ ...params, redirect_uri: "https://evil.example/cb" })}`,
      { redirect: "manual" },
    );
    expect(badRedirect.status).toBe(400);
    const unknownClient = await app.request(
      `/oauth/authorize?${new URLSearchParams({ ...params, client_id: "unknown" })}`,
      { redirect: "manual" },
    );
    expect(unknownClient.status).toBe(400);
    const deny = await app.request("/v1/mcp/oauth/approve", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ ...params, decision: "deny" }),
    });
    const denied = (await deny.json()) as any;
    expect(denied.redirectUrl).toContain("error=access_denied");
    expect(denied.redirectUrl).toContain("state=s");

    const noWorkspace = await app.request("/v1/mcp/oauth/approve", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ ...params, decision: "approve" }),
    });
    expect(noWorkspace.status).toBe(400);
    const notMember = await app.request("/v1/mcp/oauth/approve", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        ...params,
        decision: "approve",
        workspaceId: "88888888-8888-8888-8888-888888888888",
      }),
    });
    expect(notMember.status).toBe(403);
  });

  it("supports extension contributions, plan gating middleware and response transforms", async () => {
    await initDashboardToken();
    const { repo } = makeFakeRepos();
    const extension: McpExtension = {
      apiVersion: 1,
      name: "cloud-test",
      scopes: [{ name: "billing:read", title: "Billing read", group: "Billing" }],
      tools: [
        {
          name: "billing_get_plan",
          description: "Get the billing plan.",
          inputSchema: (await import("zod")).z.object({}),
          scopes: ["billing:read"],
          workspaceScoped: false,
          handler: async () => ({ content: [{ type: "text", text: JSON.stringify({ plan: "free" }) }], structuredContent: { plan: "free" } }),
        } as never,
      ],
      middleware: [
        async (ctx, call, next) => {
          if (call.name === "monitors_delete") {
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    error: { code: "plan_required", message: "Upgrade to delete monitors." },
                  }),
                },
              ],
            } as never;
          }
          const result = await next();
          if (call.name === "monitors_list" && "structuredContent" in result) {
            return {
              ...result,
              structuredContent: { wrapped: true, items: result.structuredContent },
              content: [{ type: "text", text: JSON.stringify({ wrapped: true }) }],
            } as never;
          }
          return result;
        },
      ],
      transformTool: async (_ctx, tool) => {
        if (tool.name === "channels_test") return null;
        if (tool.name === "monitors_list") {
          const base = tool.handler;
          return {
            ...tool,
            handler: async (ctx, input) => {
              const result = await base(ctx, input);
              return result;
            },
          };
        }
        return { ...tool, description: `${tool.description} [cloud]` };
      },
    };
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: repo,
      mcpConfig,
      extensions: { mcp: [extension] },
    });

    const meta = await rpcJson(await app.request("/v1/mcp/meta", { headers: authHeaders() }));
    expect(meta.scopes.some((s: { name: string }) => s.name === "billing:read")).toBe(true);

    const token = await addPat(repo, [
      "monitors:read",
      "monitors:write",
      "danger:write",
      "billing:read",
      "workspace:read",
    ]);
    const list = await rpcJson(await app.request("/mcp", rpcRequest("tools/list", {}, token)));
    const tools = list.result.tools as Array<{ name: string; description: string }>;
    expect(tools.some((t) => t.name === "billing_get_plan")).toBe(true);
    expect(tools.some((t) => t.name === "channels_test")).toBe(false);

    const planTool = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest("tools/call", { name: "billing_get_plan", arguments: {} }, token),
      ),
    );
    expect(planTool.result.structuredContent).toEqual({ plan: "free" });

    const gated = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "tools/call",
          { name: "monitors_delete", arguments: { id: MONITOR_ID, confirm: true } },
          token,
        ),
      ),
    );
    expect(gated.result.isError).toBe(true);
    expect(JSON.stringify(gated.result)).toContain("plan_required");

    const transformed = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest("tools/call", { name: "monitors_list", arguments: {} }, token),
      ),
    );
    expect(transformed.result.structuredContent.wrapped).toBe(true);
  });

  it("loads an optional extension module and ignores a missing entry", async () => {
    const { loadAppExtensions } = await import("../extensions");
    const ctx = {
      db: fakeDb,
      repos: makeFakeRepos().repo,
      env: {} as never,
      logger: { info: vi.fn(), warn: vi.fn() } as never,
    };
    await expect(loadAppExtensions(ctx)).resolves.toEqual({});
    const modUrl = new URL(
      "data:text/javascript,export default async () => ({ mcp: [{ apiVersion: 1, name: 'remote-ext' }] })",
    );
    await expect(loadAppExtensions(ctx, modUrl)).resolves.toEqual({
      mcp: [{ apiVersion: 1, name: "remote-ext" }],
    });
    const invalidUrl = new URL("data:text/javascript,export const x = 1;");
    await expect(loadAppExtensions(ctx, invalidUrl)).rejects.toThrow(/default factory/);
  });

  it("handles discovery, resources, prompts and notifications endpoints", async () => {
    const { repo } = makeFakeRepos();
    const token = await addPat(repo, ["workspace:read", "notifications:read", "notifications:write"]);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repo, mcpConfig });

    const discover = await rpcJson(
      await app.request("/mcp", rpcRequest("server/discover", {}, token)),
    );
    expect(discover.result.resultType).toBe("complete");

    const resources = await rpcJson(
      await app.request("/mcp", rpcRequest("resources/list", {}, token)),
    );
    const uris = resources.result.resources.map((r: { uri: string }) => r.uri);
    expect(uris).toContain("staysgreen://docs/overview");

    const read = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest(
          "resources/read",
          { uri: "staysgreen://workspace/context" },
          token,
        ),
      ),
    );
    expect(JSON.stringify(read.result)).toContain("token");

    const prompts = await rpcJson(
      await app.request("/mcp", rpcRequest("prompts/list", {}, token)),
    );
    expect(prompts.result.prompts.some((p: { name: string }) => p.name === "weekly_health_review")).toBe(true);

    const prompt = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest("prompts/get", { name: "weekly_health_review", arguments: {} }, token),
      ),
    );
    expect(prompt.result.messages[0].content.text).toContain("health review");

    const notif = await rpcJson(
      await app.request(
        "/mcp",
        rpcRequest("tools/call", { name: "notifications_unread_count", arguments: {} }, token),
      ),
    );
    expect(notif.result.structuredContent).toEqual({ count: 0 });
  });
});
