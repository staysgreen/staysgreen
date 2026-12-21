import { describe, expect, it, vi } from "vitest";
import { createCorePrompts, createCoreResources } from "./content";
import { parseToolError } from "./extension";
import { createCoreTools, formatPushUrl, McpApiError, type McpRuntime } from "./tools";
import type { McpCallContext } from "./extension";

const USER_ID = "11111111-1111-1111-1111-111111111111";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const ID = "33333333-3333-3333-3333-333333333333";
const ID2 = "44444444-4444-4444-4444-444444444444";

function makeCtx(overrides: Partial<McpCallContext> = {}): McpCallContext {
  return {
    userId: USER_ID,
    workspaceId: WS_ID,
    role: "owner",
    tokenId: "token-id",
    tokenKind: "pat",
    tokenScopes: ["monitors:read", "monitors:write", "danger:write", "secrets:read"],
    tokenWorkspaceId: WS_ID,
    clientId: null,
    requestId: "req-1",
    ...overrides,
  };
}

function makeRuntime() {
  const api = vi.fn(async (..._args: unknown[]) => ({ ok: true }));
  const listWorkspaces = vi.fn(async () => [{ id: WS_ID, name: "Workspace", createdAt: new Date(), role: "owner" }]);
  const getPushUrl = vi.fn(
    async (_ctx: McpCallContext, monitorId: string): Promise<{
      monitorId: string;
      pushUrl: string;
      startUrl: string;
      finishUrl: string;
      note: string;
    } | null> => ({
      monitorId,
      pushUrl: "https://api.example.com/v1/push/tok",
      startUrl: "https://api.example.com/v1/push/tok?event=start",
      finishUrl: "https://api.example.com/v1/push/tok?event=finish",
      note: "Send heartbeats",
    }),
  );
  return {
    runtime: { api, listWorkspaces, getPushUrl } as unknown as McpRuntime,
    api,
    listWorkspaces,
    getPushUrl,
  };
}

const genericInput: Record<string, unknown> = {
  id: ID,
  monitorId: ID,
  incidentId: ID2,
  statusPageId: ID,
  domainId: ID2,
  groupId: ID2,
  memberUserId: ID2,
  inviteId: ID2,
  userId: ID2,
  name: "Test",
  notes: "note",
  note: "note",
  role: "admin",
  email: "a@example.com",
  action: "pause",
  ids: [ID],
  status: "investigating",
  durationMinutes: 60,
  reason: "maintenance",
  message: "update",
  domain: "status.example.com",
  contentBase64: "aGVsbG8=",
  mimeType: "image/png",
  groupIds: [ID],
  startsAt: "2026-01-01T00:00:00Z",
  endsAt: "2026-01-01T01:00:00Z",
  recurrence: "none",
  limit: 10,
  before: "2026-01-01T00:00:00Z",
  window: "24h",
  includeUptime: true,
  unread: true,
  type: "http",
  target: "https://example.com",
  intervalSeconds: 60,
  timeoutSeconds: 30,
  failureThreshold: 1,
  scopes: ["monitors:read"],
  preset: "read_only",
  expiresInDays: 30,
  workspaceId: WS_ID,
  decision: "approve",
  response_type: "code",
  client_id: "c",
  redirect_uri: "https://client.example/cb",
  code_challenge: "x".repeat(43),
  code_challenge_method: "S256",
  resource: "https://api.example.com/mcp",
};

describe("core MCP tools", () => {
  it("exercises every tool handler through a mock runtime", async () => {
    const { runtime, api, listWorkspaces, getPushUrl } = makeRuntime();
    const tools = createCoreTools(runtime);
    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("monitors_create");
    expect(names).toContain("monitors_snooze");
    expect(names).toContain("monitors_unsnooze");
    expect(names).toContain("status_pages_upload_logo");
    expect(names).toContain("workspaces_list");

    const ctx = makeCtx();
    for (const tool of tools) {
      const result = await tool.handler.call(tool, ctx, genericInput);
      expect(result).toBeTruthy();
    }
    // Shared API handler was used for most tools.
    expect(api.mock.calls.length).toBeGreaterThan(30);
    expect(listWorkspaces).toHaveBeenCalled();
    expect(getPushUrl).toHaveBeenCalled();

    // Every tool's path/query/body wrappers produced a sane API call shape.
    const calls = api.mock.calls.map((c) => ({
      method: c[1] as string,
      path: c[2] as string,
      opts: c[3] as { query?: Record<string, unknown>; body?: unknown; formData?: FormData } | undefined,
    }));
    expect(calls.some((c) => c.path.includes(`/v1/monitors/${ID}/checks`))).toBe(true);
    expect(calls.some((c) => c.path.includes(`/v1/status-pages/${ID}/groups`) && c.method === "POST")).toBe(true);
    expect(calls.some((c) => c.path.includes("/v1/maintenance-windows") && c.method === "PATCH")).toBe(true);
    expect(calls.some((c) => c.opts?.query?.window === "24h")).toBe(true);
    expect(calls.some((c) => c.opts?.formData instanceof FormData)).toBe(true);

    // monitors_get_push_url not_found when runtime returns null
    getPushUrl.mockResolvedValueOnce(null);
    const pushTool = tools.find((t) => t.name === "monitors_get_push_url")!;
    const missing = await pushTool.handler.call(pushTool, ctx, { monitorId: ID });
    expect(parseToolError(missing)?.code).toBe("not_found");

    // Logo validation branches
    const logo = tools.find((t) => t.name === "status_pages_upload_logo")!;
    const empty = await logo.handler.call(logo, ctx, {
      statusPageId: ID,
      contentBase64: "!!!",
      mimeType: "image/png",
    });
    expect(parseToolError(empty)?.code).toBe("invalid_file");
    const dataUrl = await logo.handler.call(logo, ctx, {
      statusPageId: ID,
      contentBase64: "data:image/png;base64,aGVsbG8=",
      mimeType: "image/png",
    });
    expect(parseToolError(dataUrl)?.code).toBe("invalid_file");
    const tooBig = await logo.handler.call(logo, ctx, {
      statusPageId: ID,
      contentBase64: "A".repeat(2_900_000),
      mimeType: "image/png",
    });
    expect(parseToolError(tooBig)?.code).toBe("file_too_large");

    // Handler missing metadata yields an internal tool error (defensive path)
    const noMetaTool = {
      name: "no-meta",
      description: "",
      inputSchema: pushTool.inputSchema,
      scopes: [],
      handler: tools[0]!.handler,
    };
    const noMeta = await tools[0]!.handler.call(noMetaTool as never, ctx, {});
    expect(noMeta.isError).toBe(true);
  });

  it("accepts response-time degradation fields on monitor create/update schemas", () => {
    const { runtime } = makeRuntime();
    const tools = createCoreTools(runtime);
    const create = tools.find((t) => t.name === "monitors_create")!;
    const parsedCreate = create.inputSchema.safeParse({
      name: "api",
      type: "http",
      target: "https://example.com",
      responseTimeThresholdMs: 1200,
      responseTimeThresholdConsecutive: 4,
    });
    expect(parsedCreate.success).toBe(true);
    if (parsedCreate.success) {
      expect(parsedCreate.data).toMatchObject({
        responseTimeThresholdMs: 1200,
        responseTimeThresholdConsecutive: 4,
      });
    }
    const update = tools.find((t) => t.name === "monitors_update")!;
    expect(
      update.inputSchema.safeParse({
        id: ID,
        responseTimeThresholdMs: null,
        responseTimeThresholdConsecutive: 2,
      }).success,
    ).toBe(true);
    expect(update.inputSchema.safeParse({ id: ID, responseTimeThresholdMs: 10 }).success).toBe(false);
  });

  it("exposes structured HTTP response assertion schemas and docs", async () => {
    const { runtime } = makeRuntime();
    const tools = createCoreTools(runtime);
    const create = tools.find((t) => t.name === "monitors_create")!;
    expect(
      create.inputSchema.safeParse({
        name: "api",
        type: "http",
        target: "https://example.com",
        httpAssertions: [
          { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
          { type: "body_regex", pattern: "\\bok\\b", ignoreCase: true },
        ],
      }).success,
    ).toBe(true);
    expect(
      create.inputSchema.safeParse({
        name: "api",
        type: "http",
        target: "https://example.com",
        httpAssertions: [{ type: "body_regex", pattern: "(a+)+" }],
      }).success,
    ).toBe(false);
    expect(create.description).toContain("structured HTTP response assertions");
    const update = tools.find((t) => t.name === "monitors_update")!;
    expect(
      update.inputSchema.safeParse({
        id: ID,
        httpAssertions: [{ type: "body_size", maxBytes: 1000 }],
      }).success,
    ).toBe(true);
    expect(update.description).toContain("httpAssertions");

    const resources = createCoreResources(runtime);
    const doc = resources.find((r) => r.uri === "staysgreen://docs/monitor-types")!;
    const ctx = makeCtx();
    const out = await doc.read({
      userId: ctx.userId,
      workspaceId: ctx.workspaceId,
      role: ctx.role,
      tokenId: ctx.tokenId,
      tokenKind: ctx.tokenKind,
      tokenScopes: ctx.tokenScopes,
      tokenWorkspaceId: ctx.tokenWorkspaceId,
      clientId: ctx.clientId,
      requestId: ctx.requestId,
    });
    expect(out.text).toContain("httpAssertions");
    expect(out.text).toContain("json_path");
    expect(out.text).toContain("body_regex");
  });

  it("exposes push schedule and lifecycle fields on monitor tool schemas", () => {
    const { runtime } = makeRuntime();
    const tools = createCoreTools(runtime);
    const create = tools.find((t) => t.name === "monitors_create")!;
    const update = tools.find((t) => t.name === "monitors_update")!;
    expect(
      create.inputSchema.safeParse({
        name: "nightly",
        type: "push",
        cronExpression: "0 2 * * *",
        cronTimezone: "Europe/Berlin",
        maxRunSeconds: 600,
        graceSeconds: 300,
      }).success,
    ).toBe(true);
    expect(
      create.inputSchema.safeParse({ name: "bad", type: "push", cronExpression: "61 * * * *" }).success,
    ).toBe(false);
    expect(
      update.inputSchema.safeParse({ id: ID, cronExpression: "*/15 * * * *", cronTimezone: "UTC" }).success,
    ).toBe(true);
  });

  it("formats push URLs and handles API errors", async () => {
    expect(formatPushUrl({ id: ID, type: "push", pushToken: "tok" }, "https://api.example.com/")).toEqual({
      monitorId: ID,
      pushUrl: "https://api.example.com/v1/push/tok",
      startUrl: "https://api.example.com/v1/push/tok?event=start",
      finishUrl: "https://api.example.com/v1/push/tok?event=finish",
      note: expect.any(String),
    });
    expect(formatPushUrl({ id: ID, type: "http", pushToken: "tok" }, "https://api.example.com")).toBeNull();
    expect(formatPushUrl({ id: ID, type: "push", pushToken: null }, "https://api.example.com")).toBeNull();

    const err = new McpApiError(400, "invalid_body", "bad", { field: "x" });
    expect(err.status).toBe(400);
    expect(err.code).toBe("invalid_body");
    expect(err.message).toBe("bad");
    expect(err.details).toEqual({ field: "x" });
  });

  it("reads every core resource and builds every core prompt", async () => {
    const { runtime, listWorkspaces } = makeRuntime();
    const resources = createCoreResources(runtime);
    const ctx = makeCtx({ workspaceId: null, tokenWorkspaceId: null });
    for (const resource of resources) {
      const out = await resource.read({
        userId: ctx.userId,
        workspaceId: ctx.workspaceId,
        role: ctx.role,
        tokenId: ctx.tokenId,
        tokenKind: ctx.tokenKind,
        tokenScopes: ctx.tokenScopes,
        tokenWorkspaceId: ctx.tokenWorkspaceId,
        clientId: ctx.clientId,
        requestId: ctx.requestId,
      });
      expect(out.text.length).toBeGreaterThan(10);
    }
    expect(listWorkspaces).toHaveBeenCalled();

    const prompts = createCorePrompts();
    for (const prompt of prompts) {
      const out = await prompt.handler({ userId: USER_ID } as never, {
        monitorId: ID,
        incidentId: ID2,
        type: "dns",
        target: "example.com",
        name: "Status",
        slug: "status",
      });
      expect(out.messages[0]?.content.text.length).toBeGreaterThan(10);
    }
  });
});

describe("monitor tool schemas for new check types", () => {
  it("validates grpc/websocket/whois/smtp configs through monitors_create and monitors_update", () => {
    const tools = createCoreTools(makeRuntime().runtime);
    const create = tools.find((t) => t.name === "monitors_create")!;
    const update = tools.find((t) => t.name === "monitors_update")!;
    const configs = [
      { name: "g", type: "grpc", target: "grpc.example.com", port: 443, grpcService: "svc", grpcTls: true },
      { name: "w", type: "websocket", target: "wss://example.com/live", httpHeaders: { "X-A": "1" } },
      { name: "d", type: "whois", target: "example.com", whoisServer: "whois.example.com", expiryReminderDays: 30 },
      { name: "s", type: "smtp", target: "smtp.example.com", port: 2525, smtpStartTls: true },
    ];
    for (const config of configs) {
      expect(create.inputSchema.safeParse(config).success, JSON.stringify(config)).toBe(true);
    }
    expect(
      update.inputSchema.safeParse({ id: ID, grpcService: "svc", grpcTls: true }).success,
    ).toBe(true);
    expect(
      update.inputSchema.safeParse({ id: ID, whoisServer: "whois.example.com" }).success,
    ).toBe(true);
    expect(
      update.inputSchema.safeParse({ id: ID, smtpStartTls: true }).success,
    ).toBe(true);
    expect(
      create.inputSchema.safeParse({ name: "bad", type: "grpc", target: "grpc.example.com" }).success,
    ).toBe(false);
  });

  it("documents the new types in the MCP monitor-types resource and create prompt", async () => {
    const { runtime } = makeRuntime();
    const resources = createCoreResources(runtime);
    const doc = resources.find((r) => r.uri === "staysgreen://docs/monitor-types")!;
    const text = (await doc.read(makeCtx())).text;
    for (const type of ["grpc", "websocket", "whois", "smtp"]) {
      expect(text).toContain(`- ${type}:`);
    }
    const prompts = createCorePrompts();
    const createPrompt = prompts.find((p) => p.name === "create_monitor")!;
    expect(createPrompt.argsSchema).toBeDefined();
    for (const type of ["grpc", "websocket", "whois", "smtp"]) {
      expect(createPrompt.argsSchema!.safeParse({ type }).success).toBe(true);
    }
  });
});
