/**
 * MCP server integration: stateless Streamable HTTP endpoint (/mcp, protocol
 * 2026-07-28 only), OAuth 2.1 authorization server + protected-resource
 * metadata, PAT/OAuth token management routes and the extension-aware tool
 * execution pipeline.
 */
import { createHash, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { createInMemoryRateLimiter as createRateLimiter } from "./rate-limit";
import {
  CLIENT_CAPABILITIES_META_KEY,
  McpServer,
  acceptedContent,
  createMcpHandler,
  createRequestStateCodec,
  inputRequired,
  type AuthInfo,
  type CallToolResult,
  type InputRequiredResult,
  type ServerContext,
} from "@modelcontextprotocol/server";
import type { McpToken } from "@staysgreen/db";
import pino from "pino";
import type { AppEnv } from "../app";
import { signSession } from "../auth";
import { audit } from "../audit";
import type { Repos } from "../repositories";
import type { Role } from "../roles";
import { canManage } from "../roles";
import type { McpConfig } from "./config";
import {
  INTERNAL_SECRETS_HEADER,
  signInternalSecretsHeader,
} from "../channel-secrets";
import {
  authenticateMcpBearer,
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  createStoredMcpToken,
  generateAuthCode,
  generateClientId,
  hashSecret,
  isSafeRedirectUri,
  issuerFor,
  parseScopeList,
  protectedResourceMetadataUrl,
  resolveOAuthClient,
  verifyPkceS256,
  wwwAuthenticate,
  type ResolvedClient,
} from "./auth";
import { createCorePrompts, createCoreResources } from "./content";
import { createConcurrencyGuard } from "./rate-limit";
import { buildMcpCatalog, hasScopes, type McpCatalog } from "./scopes";
import {
  McpApiError,
  createCoreTools,
  formatPushUrl,
  type ApiCallOptions,
  type McpRuntime,
} from "./tools";
import {
  parseToolError,
  toolError,
  type AppExtensions,
  type McpCallContext,
  type McpExtension,
  type McpPromptDefinition,
  type McpResourceDefinition,
  type McpTokenContext,
  type McpToolDefinition,
  type McpToolResult,
} from "./extension";

export interface McpModuleDeps {
  /** The root Hono app, used for in-process REST calls (no network hop). */
  app: Hono<AppEnv>;
  repos: Repos;
  jwtSecret: string;
  config: McpConfig;
  dashboardUrl: string;
  extensions?: McpExtension[];
  logger?: pino.Logger;
}

export interface McpModule {
  publicRoutes: Hono<AppEnv>;
  managementRoutes: Hono<AppEnv>;
}

const ROLES: readonly Role[] = ["viewer", "member", "admin", "owner"];
const ROLE_RANK: Record<Role, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };
const SECRET_KEYS = new Set([
  "pushToken",
  "slackWebhookUrl",
  "webhookUrl",
  "webhookSecret",
  "discordWebhookUrl",
  "ntfyToken",
  "gotifyAppToken",
  "teamsWebhookUrl",
  "pagerdutyRoutingKey",
  "inviteUrl",
  // HTTP monitor request bodies may contain credentials/tokens
  "httpBody",
  // workspace_invites POST returns the raw invite row (including its secret token)
  "token",
  // REST API personal access tokens and OAuth/credential fields
  "apiToken",
  "accessToken",
  "refreshToken",
  "tokenHash",
]);
const SENSITIVE_HEADER_RE = /authorization|cookie|token|secret|api[-_]?key/i;
const ACCESS_TOKEN_SENTINEL_RE =
  /secret|token|password|authorization|cookie|apikey|api_key|webhook|routing[-_]?key|inviteurl|httpbody/i;
/** Redact token-shaped values wherever they appear, even under innocuous keys. */
const TOKEN_VALUE_RE = /(?:sg_pat_|sgmcp_|sgmo_|sgmr_|sgac_)[A-Za-z0-9_-]+/g;

function redactTokenValues(value: string): string {
  return value.replace(TOKEN_VALUE_RE, "[redacted]");
}

function asRole(value: string): Role {
  return (ROLES as readonly string[]).includes(value) ? (value as Role) : "viewer";
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

function argsHash(tool: string, workspaceId: string | null, args: Record<string, unknown>): string {
  return createHash("sha256").update(`${tool}\0${workspaceId ?? ""}\0${stableStringify(args)}`).digest("hex");
}

export function redactSecretsDeep(value: unknown, key?: string): unknown {
  if (key && SECRET_KEYS.has(key)) {
    return value === null || value === undefined ? value : "[redacted]";
  }
  if (key === "httpHeaders" && value && typeof value === "object" && !Array.isArray(value)) {
    const out: Record<string, unknown> = {};
    for (const [name, headerValue] of Object.entries(value)) {
      out[name] = SENSITIVE_HEADER_RE.test(name) ? "[redacted]" : redactSecretsDeep(headerValue);
    }
    return out;
  }
  if (typeof value === "string") return redactTokenValues(value);
  if (Array.isArray(value)) return value.map((item) => redactSecretsDeep(item));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactSecretsDeep(v, k);
    return out;
  }
  return value;
}

export function redactAuditValue(value: unknown, key?: string, depth = 0): unknown {
  if (depth > 6) return "[truncated]";
  if (key === "contentBase64" && typeof value === "string") return `<base64:${value.length} chars>`;
  if (key === "httpHeaders") return "[redacted]";
  if (key && ACCESS_TOKEN_SENTINEL_RE.test(key)) return "[redacted]";
  if (typeof value === "string") {
    const bounded = value.length > 1000 ? `${value.slice(0, 1000)}…` : value;
    return redactTokenValues(bounded);
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactAuditValue(v, key, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactAuditValue(v, k, depth + 1);
    return out;
  }
  return value;
}

function clientIp(c: Context<AppEnv>): string {
  const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || c.req.header("x-real-ip") || "unknown").slice(0, 100);
}

function extendSchema(schema: z.ZodType, extra: z.ZodRawShape): z.ZodType {
  if (schema instanceof z.ZodObject) return schema.extend(extra);
  return z.intersection(schema, z.object(extra));
}

function appendQuery(url: string, params: Record<string, string | undefined>): string {
  const out = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) out.searchParams.set(key, value);
  }
  return out.toString();
}

function isInputRequired(result: McpToolResult): result is InputRequiredResult {
  return "resultType" in result && result.resultType === "input_required";
}

function supportsFormElicitation(sctx: ServerContext): boolean {
  const envelope = (sctx.mcpReq.envelope ?? {}) as Record<string, unknown>;
  const caps = envelope[CLIENT_CAPABILITIES_META_KEY] as { elicitation?: unknown } | undefined;
  return Boolean(caps && typeof caps === "object" && caps.elicitation);
}

interface ValidatedAuthRequest {
  client: ResolvedClient;
  responseType: "code";
  redirectUri: string;
  scopes: string[];
  state: string | undefined;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  resource: string;
}

interface AuthorizationError {
  error: string;
  error_description: string;
  /** Present only after client + redirect_uri were validated (can be redirected to). */
  redirectUri?: string;
  state?: string;
}

type OAuthQueryParams = Record<string, string | undefined>;

function readAuthParams(source: Record<string, unknown>): OAuthQueryParams {
  const keys = [
    "response_type",
    "client_id",
    "redirect_uri",
    "scope",
    "state",
    "code_challenge",
    "code_challenge_method",
    "resource",
  ];
  const out: OAuthQueryParams = {};
  for (const key of keys) {
    const v = source[key];
    if (typeof v === "string") out[key] = v;
  }
  return out;
}

async function parseOAuthBody(c: Context<AppEnv>): Promise<Record<string, string> | null> {
  const ct = (c.req.header("content-type") ?? "").toLowerCase();
  try {
    if (ct.includes("application/json")) {
      const raw = (await c.req.json()) as unknown;
      if (!raw || typeof raw !== "object") return null;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === "string") out[k] = v;
      }
      return out;
    }
    if (ct.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(await c.req.text());
      const out: Record<string, string> = {};
      for (const [k, v] of params.entries()) out[k] = v;
      return out;
    }
  } catch {
    return null;
  }
  return null;
}

export function createMcpModule(deps: McpModuleDeps): McpModule {
  const { app, repos, jwtSecret, config, dashboardUrl } = deps;
  const logger = deps.logger ?? pino({ level: process.env.LOG_LEVEL ?? "info" });
  const extensions = deps.extensions ?? [];
  const catalog = buildMcpCatalog(extensions);
  const publicUrl = config.publicUrl!;
  const issuer = issuerFor(config);

  const mcpLimiter = createRateLimiter({
    limit: config.rateLimitPerMinute,
    windowMs: 60_000,
    maxIps: 50_000,
  });
  const authEndpointLimiter = createRateLimiter({ limit: 60, windowMs: 60_000, maxIps: 20_000 });
  const authorizeLimiter = createRateLimiter({ limit: 120, windowMs: 60_000, maxIps: 20_000 });
  const dcrLimiter = createRateLimiter({ limit: 20, windowMs: 60_000, maxIps: 10_000 });
  const concurrency = createConcurrencyGuard(config.maxConcurrency);

  // ---- in-process REST runtime ----

  const runtime: McpRuntime = {
    async api<T = unknown>(ctx: McpCallContext, method: string, path: string, opts: ApiCallOptions = {}): Promise<T> {
      const token = await signSession(ctx.userId, jwtSecret, 60);
      const headers: Record<string, string> = {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        // Lets channel routes return raw secrets to the MCP output layer,
        // which redacts them again unless the token has secrets:read.
        [INTERNAL_SECRETS_HEADER]: signInternalSecretsHeader(jwtSecret),
      };
      if (ctx.workspaceId) headers["x-workspace-id"] = ctx.workspaceId;
      let url = path;
      if (opts.query) {
        const qs = new URLSearchParams();
        for (const [key, value] of Object.entries(opts.query)) {
          if (value !== undefined && value !== null) qs.set(key, String(value));
        }
        const s = qs.toString();
        if (s) url += `${url.includes("?") ? "&" : "?"}${s}`;
      }
      let body: RequestInit["body"] | undefined;
      if (opts.formData) {
        body = opts.formData;
      } else if (opts.body !== undefined) {
        headers["content-type"] = "application/json";
        body = JSON.stringify(opts.body);
      }
      const res = await app.request(url, { method, headers, body });
      const text = await res.text();
      let data: unknown = text;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          // non-JSON (export endpoints are JSON; keep raw text as fallback)
        }
      } else {
        data = null;
      }
      if (!res.ok) {
        const obj = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
        const code = typeof obj.error === "string" ? obj.error : `http_${res.status}`;
        const message =
          typeof obj.message === "string"
            ? obj.message
            : typeof obj.error === "string"
              ? obj.error
              : `REST request failed with status ${res.status}`;
        throw new McpApiError(res.status, code, message, obj.details);
      }
      return data as T;
    },

    async listWorkspaces(ctx) {
      const memberships = await repos.listWorkspacesForUser(ctx.userId);
      const filtered = ctx.tokenWorkspaceId
        ? memberships.filter((m) => m.workspace.id === ctx.tokenWorkspaceId)
        : memberships;
      return filtered.map(({ workspace, role }) => ({
        id: workspace.id,
        name: workspace.name,
        createdAt: workspace.createdAt,
        role,
      }));
    },

    async getPushUrl(ctx, monitorId) {
      const ws = ctx.workspaceId;
      if (!ws) throw new McpApiError(400, "workspace_required", "workspaceId is required.");
      const monitor = await repos.getMonitor(monitorId, ws);
      if (!monitor) return null;
      if (monitor.type !== "push") {
        throw new McpApiError(400, "not_a_push_monitor", "Only push monitors have a heartbeat URL.");
      }
      const formatted = formatPushUrl(monitor, issuer);
      return formatted;
    },
  };

  const coreTools = createCoreTools(runtime);
  const coreResources = createCoreResources(runtime);
  const corePrompts = createCorePrompts();

  // ---- effective catalog (extensions aware) ----

  async function effectiveTools(tokenCtx: McpTokenContext): Promise<Array<{ tool: McpToolDefinition; schema: z.ZodType }>> {
    const map = new Map<string, McpToolDefinition>();
    for (const tool of [...coreTools, ...extensions.flatMap((e) => e.tools ?? [])]) map.set(tool.name, tool);
    let list = [...map.values()].filter((tool) => hasScopes(tokenCtx.tokenScopes, tool.scopes));
    for (const ext of extensions) {
      if (!ext.transformTool) continue;
      const next: McpToolDefinition[] = [];
      for (const tool of list) {
        // Bind the handler to its definition so extensions can wrap it with a
        // plain `originalHandler(ctx, input)` call without losing per-tool
        // runtime metadata (shared handler uses `this` for its API spec).
        const candidate =
          tool.handler === undefined ? tool : { ...tool, handler: tool.handler.bind(tool) };
        const transformed = await ext.transformTool(tokenCtx, candidate);
        if (transformed) next.push(transformed);
      }
      list = next;
    }
    list = list.filter((tool) => hasScopes(tokenCtx.tokenScopes, tool.scopes));
    list.sort((a, b) => a.name.localeCompare(b.name));
    const needsWorkspace = tokenCtx.tokenWorkspaceId === null;
    return list.map((tool) => {
      let schema: z.ZodType = tool.inputSchema;
      if (tool.workspaceScoped !== false && needsWorkspace) {
        schema = extendSchema(schema, {
          workspaceId: z.guid().describe("Target workspace id (required for multi-workspace tokens; see workspaces_list)."),
        });
      }
      if (tool.annotations?.destructiveHint || tool.confirmation) {
        schema = extendSchema(schema, {
          confirm: z
            .boolean()
            .optional()
            .describe("Set true after user approval (fallback used only when the client lacks elicitation support)."),
        });
      }
      return { tool, schema };
    });
  }

  async function effectiveResources(tokenCtx: McpTokenContext): Promise<McpResourceDefinition[]> {
    let list = [...coreResources, ...extensions.flatMap((e) => e.resources ?? [])];
    for (const ext of extensions) {
      if (!ext.transformResource) continue;
      const next: McpResourceDefinition[] = [];
      for (const resource of list) {
        const transformed = await ext.transformResource(tokenCtx, resource);
        if (transformed) next.push(transformed);
      }
      list = next;
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  async function effectivePrompts(tokenCtx: McpTokenContext): Promise<McpPromptDefinition[]> {
    let list = [...corePrompts, ...extensions.flatMap((e) => e.prompts ?? [])];
    for (const ext of extensions) {
      if (!ext.transformPrompt) continue;
      const next: McpPromptDefinition[] = [];
      for (const prompt of list) {
        const transformed = await ext.transformPrompt(tokenCtx, prompt);
        if (transformed) next.push(transformed);
      }
      list = next;
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  // ---- tool execution pipeline ----

  const requestStateCodec = createRequestStateCodec<{ tool: string; argsHash: string; workspaceId: string | null; exp?: number }>({
    key: createHash("sha256").update(`staysgreen:mcp-request-state:${jwtSecret}`).digest(),
    ttlSeconds: 600,
    bind: (ctx) => ctx.http?.authInfo?.clientId ?? "",
  });

  async function resolveCallContext(
    tokenCtx: McpTokenContext,
    tool: McpToolDefinition,
    rawInput: Record<string, unknown>,
  ): Promise<{ ctx: McpCallContext; workspaceError?: McpToolResult }> {
    if (tool.workspaceScoped === false) {
      return {
        ctx: {
          ...tokenCtx,
          workspaceId: tokenCtx.tokenWorkspaceId,
          role: tokenCtx.role,
        },
      };
    }
    let workspaceId: string;
    if (tokenCtx.tokenWorkspaceId) {
      workspaceId = tokenCtx.tokenWorkspaceId;
    } else {
      const requested = rawInput.workspaceId;
      if (typeof requested !== "string" || requested.length === 0) {
        return {
          ctx: { ...tokenCtx, workspaceId: null, role: "viewer" },
          workspaceError: toolError(
            "workspace_required",
            "workspaceId is required for multi-workspace tokens. Call workspaces_list first.",
          ),
        };
      }
      workspaceId = requested;
    }
    const member = await repos.getMember(workspaceId, tokenCtx.userId);
    if (!member) {
      return {
        ctx: { ...tokenCtx, workspaceId: null, role: "viewer" },
        workspaceError: toolError("forbidden", "You are not a member of the requested workspace."),
      };
    }
    return {
      ctx: { ...tokenCtx, workspaceId, role: asRole(member.role) },
    };
  }

  async function executeTool(
    tool: McpToolDefinition,
    rawArgs: unknown,
    sctx: ServerContext,
    tokenCtx: McpTokenContext,
  ): Promise<McpToolResult> {
    const startedAt = Date.now();
    const rawInput = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
    const writeAudit = async (workspaceId: string | null, result: McpToolResult): Promise<void> => {
      const error = isInputRequired(result) ? null : parseToolError(result);
      try {
        await repos.insertMcpToolCall({
          workspaceId,
          userId: tokenCtx.userId,
          tokenId: tokenCtx.tokenId,
          toolName: tool.name,
          clientId: tokenCtx.clientId,
          isError: Boolean(!isInputRequired(result) && result.isError),
          errorCode: error?.code ?? null,
          durationMs: Date.now() - startedAt,
          arguments: redactAuditValue(rawInput) as Record<string, unknown> | null,
          requestId: tokenCtx.requestId,
        });
      } catch (err) {
        logger.warn({ err, tool: tool.name }, "MCP tool-call audit write failed");
      }
    };

    let resolved: Awaited<ReturnType<typeof resolveCallContext>>;
    try {
      resolved = await resolveCallContext(tokenCtx, tool, rawInput);
    } catch (err) {
      logger.error({ err, tool: tool.name }, "MCP tool workspace resolution failed");
      const failure = toolError("internal_error", "Could not resolve workspace context.");
      await writeAudit(tokenCtx.tokenWorkspaceId, failure);
      return failure;
    }
    let result: McpToolResult;

    if (resolved.workspaceError) {
      result = resolved.workspaceError;
    } else {
      const ctx = resolved.ctx;
      try {
        if (!hasScopes(ctx.tokenScopes, tool.scopes)) {
          result = toolError("insufficient_scope", `Missing required scope(s): ${tool.scopes.join(", ")}`, {
            requiredScopes: tool.scopes,
          });
        } else if (tool.minRole && ROLE_RANK[ctx.role] < ROLE_RANK[tool.minRole]) {
          result = toolError("forbidden", `This tool requires the ${tool.minRole} role in the workspace.`);
        } else {
          const clean: Record<string, unknown> = { ...rawInput };
          delete clean.workspaceId;
          delete clean.confirm;
          const needsConfirmation =
            tool.annotations?.destructiveHint === true || typeof tool.confirmation === "function";

          const coreExecution = async (): Promise<McpToolResult> => {
            if (needsConfirmation) {
              const message = tool.confirmation
                ? tool.confirmation(ctx, clean)
                : tool.annotations?.destructiveHint
                  ? `Execute destructive tool ${tool.name}?`
                  : null;
              if (message) {
                const hash = argsHash(tool.name, ctx.workspaceId, clean);
                if (supportsFormElicitation(sctx)) {
                  const confirmSchema = z.object({
                    confirm: z.boolean().describe("Check to confirm this destructive operation"),
                  });
                  const accepted = acceptedContent(sctx.mcpReq.inputResponses, "confirm", confirmSchema);
                  if (accepted?.confirm !== true) {
                    const hasRetryState = sctx.mcpReq.requestState() !== undefined;
                    if (hasRetryState) {
                      return toolError("confirmation_declined", "The user declined or cancelled the confirmation.");
                    }
                    const state = await requestStateCodec.mint(
                      { tool: tool.name, argsHash: hash, workspaceId: ctx.workspaceId },
                      sctx,
                    );
                    return inputRequired({
                      requestState: state,
                      inputRequests: {
                        confirm: inputRequired.elicit({
                          message,
                          requestedSchema: confirmSchema,
                        }),
                      },
                    });
                  }
                  const verified = sctx.mcpReq.requestState<{
                    tool: string;
                    argsHash: string;
                    workspaceId: string | null;
                  }>();
                  if (!verified || verified.tool !== tool.name || verified.argsHash !== hash || verified.workspaceId !== ctx.workspaceId) {
                    return toolError("confirmation_mismatch", "Confirmation state does not match this tool call.");
                  }
                } else if (rawInput.confirm !== true) {
                  return toolError(
                    "confirmation_required",
                    `${message} Call this tool again with confirm: true after the user approves.`,
                    { tool: tool.name },
                  );
                }
              }
            }
            return tool.handler.call(tool, ctx, clean);
          };

          const middleware = extensions.flatMap((ext) => ext.middleware ?? []);
          let index = 0;
          const next = async (): Promise<McpToolResult> => {
            if (index < middleware.length) {
              const mw = middleware[index++]!;
              return mw(ctx, { name: tool.name, arguments: clean }, next);
            }
            return coreExecution();
          };
          result = await next();
        }
      } catch (err) {
        if (err instanceof McpApiError) {
          result = toolError(err.code, err.message, err.details);
        } else {
          logger.error({ err, tool: tool.name }, "MCP tool execution failed");
          result = toolError("internal_error", "Unexpected error while executing the tool.");
        }
      }

      // Redact secrets from successful structured outputs before the model sees them.
      if (
        !isInputRequired(result) &&
        !result.isError &&
        result.structuredContent !== undefined &&
        !hasScopes(ctx.tokenScopes, ["secrets:read"])
      ) {
        const redacted = redactSecretsDeep(result.structuredContent);
        result = {
          ...result,
          structuredContent: redacted as Record<string, unknown>,
          content: [{ type: "text", text: JSON.stringify(redacted) }],
        } as CallToolResult;
      }
    }

    await writeAudit(resolved.ctx.workspaceId, result);
    return result;
  }

  // ---- per-request MCP server ----

  async function createServerForRequest(tokenCtx: McpTokenContext): Promise<McpServer> {
    const server = new McpServer(
      { name: "staysgreen", version: "0.2.0" },
      {
        instructions:
          "StaysGreen uptime monitoring MCP server. Read staysgreen://docs/overview before mutating. Use workspaces_list when using a multi-workspace token. Destructive tools require confirmation; ask the user before calling them.",
        cacheHints: {
          "tools/list": { ttlMs: 30_000, cacheScope: "private" },
          "resources/list": { ttlMs: 30_000, cacheScope: "private" },
          "resources/templates/list": { ttlMs: 30_000, cacheScope: "private" },
          "prompts/list": { ttlMs: 30_000, cacheScope: "private" },
          "resources/read": { ttlMs: 0, cacheScope: "private" },
          "server/discover": { ttlMs: 300_000, cacheScope: "private" },
        },
        requestState: { verify: requestStateCodec.verify },
      },
    );

    const tools = await effectiveTools(tokenCtx);
    for (const { tool, schema } of tools) {
      server.registerTool(
        tool.name,
        {
          ...(tool.title ? { title: tool.title } : {}),
          description: tool.description,
          inputSchema: schema as never,
          ...(tool.outputSchema ? { outputSchema: tool.outputSchema as never } : {}),
          ...(tool.annotations ? { annotations: tool.annotations } : {}),
          ...(tool._meta ? { _meta: tool._meta } : {}),
        } as never,
        (async (args: unknown, sctx: ServerContext) => executeTool(tool, args, sctx, tokenCtx)) as never,
      );
    }
    const resources = await effectiveResources(tokenCtx);
    for (const resource of resources) {
      server.registerResource(
        resource.name,
        resource.uri,
        {
          ...(resource.title ? { title: resource.title } : {}),
          ...(resource.description ? { description: resource.description } : {}),
          ...(resource.mimeType ? { mimeType: resource.mimeType } : {}),
        },
        async (uri: URL) => {
          const out = await resource.read(tokenCtx);
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: out.mimeType ?? resource.mimeType ?? "text/plain",
                text: out.text,
              },
            ],
          };
        },
      );
    }
    const prompts = await effectivePrompts(tokenCtx);
    for (const prompt of prompts) {
      server.registerPrompt(
        prompt.name,
        {
          ...(prompt.title ? { title: prompt.title } : {}),
          ...(prompt.description ? { description: prompt.description } : {}),
          ...(prompt.argsSchema ? { argsSchema: prompt.argsSchema as never } : {}),
        } as never,
        (async (args: unknown) => {
          const out = await prompt.handler(tokenCtx, (args ?? {}) as Record<string, unknown>);
          return { description: prompt.description, messages: out.messages };
        }) as never,
      );
    }

    return server;
  }

  const mcpHandler = createMcpHandler(
    async (ctx) => {
      const tokenCtx = (ctx.authInfo?.extra?.mcp as McpTokenContext | undefined) ?? null;
      if (!tokenCtx) throw new Error("MCP authentication context missing");
      return createServerForRequest(tokenCtx);
    },
    {
      legacy: "reject",
      responseMode: "json",
      maxRequestBodySize: 4 * 1024 * 1024,
      logger: {
        debug: (msg: unknown) => logger.debug(msg),
        warn: (msg: unknown) => logger.warn(msg),
      },
      onerror: (err) => logger.warn({ err }, "MCP handler error"),
    },
  );

  // ---- OAuth helpers ----

  async function validateAuthorizationRequest(
    params: OAuthQueryParams,
  ): Promise<{ ok: true; value: ValidatedAuthRequest } | { ok: false; error: AuthorizationError }> {
    const fail = (error: string, description: string): { ok: false; error: AuthorizationError } => ({
      ok: false,
      error: { error, error_description: description },
    });
    if (!params.client_id) return fail("invalid_request", "client_id is required");
    if (!params.redirect_uri) return fail("invalid_request", "redirect_uri is required");
    if (!isSafeRedirectUri(params.redirect_uri)) return fail("invalid_request", "redirect_uri is not allowed");
    const client = await resolveOAuthClient(params.client_id, repos, config);
    if (!client) return fail("invalid_client", "unknown client_id");
    if (!client.redirectUris.includes(params.redirect_uri)) {
      return fail("invalid_request", "redirect_uri is not registered for this client");
    }
    const redirect = {
      redirectUri: params.redirect_uri,
      ...(params.state !== undefined && params.state.length <= 1024 ? { state: params.state } : {}),
    };
    const redirectFail = (error: string, description: string): { ok: false; error: AuthorizationError } => ({
      ok: false,
      error: { error, error_description: description, ...redirect },
    });
    if (params.response_type !== "code") return redirectFail("unsupported_response_type", "response_type must be code");
    if (params.code_challenge_method !== "S256") {
      return redirectFail("invalid_request", "code_challenge_method must be S256");
    }
    if (!params.code_challenge || !/^[A-Za-z0-9\-_]{43,128}$/.test(params.code_challenge)) {
      return redirectFail("invalid_request", "a valid PKCE code_challenge is required");
    }
    if (!params.resource) return redirectFail("invalid_request", "resource is required");
    if (params.resource !== publicUrl) return redirectFail("invalid_target", "resource does not match this MCP server");
    if (params.state && params.state.length > 1024) return redirectFail("invalid_request", "state is too long");
    const scopes = parseScopeList(params.scope, catalog);
    if (!scopes) return redirectFail("invalid_scope", "one or more requested scopes are unknown");
    return {
      ok: true,
      value: {
        client,
        responseType: "code",
        redirectUri: params.redirect_uri,
        scopes,
        state: params.state,
        codeChallenge: params.code_challenge,
        codeChallengeMethod: "S256",
        resource: params.resource,
      },
    };
  }

  function redirectWithResult(
    req: ValidatedAuthRequest,
    extra: Record<string, string | undefined>,
  ): string {
    return appendQuery(req.redirectUri, {
      ...extra,
      ...(req.state !== undefined ? { state: req.state } : {}),
      iss: issuer,
    });
  }

  // ---- public routes ----

  const publicRoutes = new Hono<AppEnv>();

  publicRoutes.get("/.well-known/oauth-protected-resource", (c) =>
    c.json(buildProtectedResourceMetadata(config, catalog.scopes.map((s) => s.name)), 200, {
      "cache-control": "public, max-age=300",
    }),
  );
  publicRoutes.get("/.well-known/oauth-protected-resource/*", (c) =>
    c.json(buildProtectedResourceMetadata(config, catalog.scopes.map((s) => s.name)), 200, {
      "cache-control": "public, max-age=300",
    }),
  );
  publicRoutes.get("/.well-known/oauth-authorization-server", (c) =>
    c.json(buildAuthorizationServerMetadata(config, catalog.scopes.map((s) => s.name)), 200, {
      "cache-control": "public, max-age=300",
    }),
  );

  publicRoutes.post("/oauth/register", async (c) => {
    if (!config.dcrEnabled) return c.json({ error: "registration_disabled" }, 404);
    if (!dcrLimiter.allow(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
    const ct = (c.req.header("content-type") ?? "").toLowerCase();
    if (!ct.includes("application/json")) {
      return c.json({ error: "invalid_client_metadata", error_description: "Content-Type must be application/json" }, 400);
    }
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "invalid_client_metadata", error_description: "Body must be a JSON object" }, 400);
    }
    const obj = body as Record<string, unknown>;
    const redirectUris = Array.isArray(obj.redirect_uris)
      ? obj.redirect_uris.filter((u): u is string => typeof u === "string")
      : [];
    if (
      redirectUris.length === 0 ||
      redirectUris.length > 10 ||
      !redirectUris.every(isSafeRedirectUri) ||
      redirectUris.some((u) => u.length > 2048)
    ) {
      return c.json(
        { error: "invalid_redirect_uri", error_description: "redirect_uris must be 1-10 HTTPS or localhost redirect URIs" },
        400,
      );
    }
    const authMethod = obj.token_endpoint_auth_method;
    if (authMethod !== undefined && authMethod !== "none") {
      return c.json({ error: "invalid_client_metadata", error_description: "Only public clients (none) are supported" }, 400);
    }
    const grantTypes = Array.isArray(obj.grant_types)
      ? obj.grant_types.filter((g): g is string => typeof g === "string")
      : ["authorization_code", "refresh_token"];
    if (
      grantTypes.length === 0 ||
      !grantTypes.includes("authorization_code") ||
      grantTypes.some((g) => g !== "authorization_code" && g !== "refresh_token")
    ) {
      return c.json(
        { error: "invalid_client_metadata", error_description: "Unsupported grant_types" },
        400,
      );
    }
    const responseTypes = Array.isArray(obj.response_types)
      ? obj.response_types.filter((g): g is string => typeof g === "string")
      : ["code"];
    if (responseTypes.length !== 1 || responseTypes[0] !== "code") {
      return c.json({ error: "invalid_client_metadata", error_description: "response_types must be [\"code\"]" }, 400);
    }
    const name =
      typeof obj.client_name === "string" && obj.client_name.trim()
        ? obj.client_name.trim().slice(0, 100)
        : "MCP client";
    const clientId = generateClientId();
    await repos.createMcpClient({
      clientId,
      name,
      redirectUris,
      tokenEndpointAuthMethod: "none",
      grantTypes: [...new Set(grantTypes)],
      responseTypes: ["code"],
      metadataUrl: null,
    });
    return c.json(
      {
        client_id: clientId,
        client_name: name,
        redirect_uris: redirectUris,
        grant_types: [...new Set(grantTypes)],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        client_id_issued_at: Math.floor(Date.now() / 1000),
      },
      201,
      { "cache-control": "no-store" },
    );
  });

  publicRoutes.get("/oauth/authorize", async (c) => {
    if (!authorizeLimiter.allow(clientIp(c))) {
      return c.json({ error: "invalid_request", error_description: "Too many requests" }, 429, {
        "cache-control": "no-store",
      });
    }
    const params = readAuthParams({
      response_type: c.req.query("response_type"),
      client_id: c.req.query("client_id"),
      redirect_uri: c.req.query("redirect_uri"),
      scope: c.req.query("scope"),
      state: c.req.query("state"),
      code_challenge: c.req.query("code_challenge"),
      code_challenge_method: c.req.query("code_challenge_method"),
      resource: c.req.query("resource"),
    });
    const validated = await validateAuthorizationRequest(params);
    if (!validated.ok) {
      const { error, error_description, redirectUri, state } = validated.error;
      if (redirectUri) {
        return c.redirect(
          appendQuery(redirectUri, {
            error,
            error_description,
            ...(state !== undefined ? { state } : {}),
            iss: issuer,
          }),
        );
      }
      return c.json({ error, error_description }, 400);
    }
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, v);
    const target = `${dashboardUrl.replace(/\/+$/, "")}/oauth/authorize?${qs.toString()}`;
    return c.redirect(target);
  });

  publicRoutes.post("/oauth/token", async (c) => {
    if (!authEndpointLimiter.allow(clientIp(c))) {
      return c.json({ error: "invalid_request", error_description: "Too many requests" }, 429);
    }
    const body = await parseOAuthBody(c);
    if (!body) {
      return c.json({ error: "invalid_request", error_description: "Expected form-encoded or JSON body" }, 400, {
        "cache-control": "no-store",
      });
    }
    const errorResponse = (status: 400 | 401 | 429, error: string, description: string) =>
      c.json({ error, error_description: description }, status, { "cache-control": "no-store", pragma: "no-cache" });
    const issueTokens = async (args: {
      userId: string;
      workspaceId: string | null;
      scopes: string[];
      clientId: string;
      clientName: string;
      familyId: string;
    }) => {
      const access = await createStoredMcpToken(repos, {
        userId: args.userId,
        workspaceId: args.workspaceId,
        name: `OAuth: ${args.clientName}`,
        kind: "oauth_access",
        scopes: args.scopes,
        expiresAt: new Date(Date.now() + config.accessTokenTtlSeconds * 1000),
        resource: publicUrl,
        clientId: args.clientId,
        familyId: args.familyId,
        userAgent: c.req.header("user-agent")?.slice(0, 500) ?? null,
      });
      const refresh = await createStoredMcpToken(repos, {
        userId: args.userId,
        workspaceId: args.workspaceId,
        name: `OAuth refresh: ${args.clientName}`,
        kind: "oauth_refresh",
        scopes: args.scopes,
        expiresAt: new Date(Date.now() + config.refreshTokenTtlDays * 24 * 3600 * 1000),
        resource: publicUrl,
        clientId: args.clientId,
        familyId: args.familyId,
        userAgent: c.req.header("user-agent")?.slice(0, 500) ?? null,
      });
      return { access, refresh };
    };

    if (body.grant_type === "authorization_code") {
      const { client_id, code, redirect_uri, code_verifier, resource } = body;
      if (!client_id || !code || !redirect_uri || !code_verifier || !resource) {
        return errorResponse(400, "invalid_request", "Missing required authorization_code parameters");
      }
      if (resource !== publicUrl) return errorResponse(400, "invalid_target", "resource does not match this MCP server");
      const row = await repos.getMcpAuthCodeByHash(hashSecret(code));
      if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now()) {
        return errorResponse(400, "invalid_grant", "Invalid or expired authorization code");
      }
      if (row.clientId !== client_id) return errorResponse(400, "invalid_grant", "client_id mismatch");
      if (row.redirectUri !== redirect_uri) return errorResponse(400, "invalid_grant", "redirect_uri mismatch");
      if (row.resource !== resource) return errorResponse(400, "invalid_grant", "resource mismatch");
      if (row.codeChallengeMethod !== "S256" || !verifyPkceS256(code_verifier, row.codeChallenge)) {
        return errorResponse(400, "invalid_grant", "PKCE verification failed");
      }
      if (row.workspaceId) {
        const member = await repos.getMember(row.workspaceId, row.userId);
        if (!member) return errorResponse(400, "invalid_grant", "User is no longer a member of the selected workspace");
      }
      const consumed = await repos.consumeMcpAuthCode(row.id);
      if (!consumed) return errorResponse(400, "invalid_grant", "Authorization code already used");
      const client = await resolveOAuthClient(client_id, repos, config).catch(() => null);
      const clientName = client?.name ?? "MCP client";
      const familyId = randomUUID();
      const { access, refresh } = await issueTokens({
        userId: row.userId,
        workspaceId: row.workspaceId,
        scopes: row.scopes,
        clientId: client_id,
        clientName,
        familyId,
      });
      return c.json(
        {
          access_token: access.raw,
          token_type: "Bearer",
          expires_in: config.accessTokenTtlSeconds,
          refresh_token: refresh.raw,
          scope: row.scopes.join(" "),
        },
        200,
        { "cache-control": "no-store", pragma: "no-cache" },
      );
    }

    if (body.grant_type === "refresh_token") {
      const { client_id, refresh_token, resource } = body;
      if (!client_id || !refresh_token || !resource) {
        return errorResponse(400, "invalid_request", "Missing required refresh_token parameters");
      }
      if (resource !== publicUrl) return errorResponse(400, "invalid_target", "resource does not match this MCP server");
      const row = await repos.getMcpTokenByHash(hashSecret(refresh_token));
      if (!row || row.kind !== "oauth_refresh") {
        return errorResponse(400, "invalid_grant", "Invalid refresh token");
      }
      if (row.revokedAt) {
        // Reuse of an already-rotated/revoked refresh token: revoke the whole family.
        if (row.familyId) await repos.revokeMcpTokenFamily(row.familyId);
        return errorResponse(400, "invalid_grant", "Refresh token has been revoked");
      }
      if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
        return errorResponse(400, "invalid_grant", "Refresh token expired");
      }
      if (row.clientId !== client_id) return errorResponse(400, "invalid_grant", "client_id mismatch");
      if (row.resource && row.resource !== publicUrl) return errorResponse(400, "invalid_grant", "resource mismatch");
      if (row.workspaceId) {
        const member = await repos.getMember(row.workspaceId, row.userId);
        if (!member) return errorResponse(400, "invalid_grant", "User is no longer a member of the selected workspace");
      }
      const revoked = await repos.revokeMcpToken(row.id, row.userId);
      if (!revoked) return errorResponse(400, "invalid_grant", "Refresh token rotation failed");
      const client = await resolveOAuthClient(client_id, repos, config).catch(() => null);
      const clientName = client?.name ?? "MCP client";
      const familyId = row.familyId ?? randomUUID();
      const { access, refresh } = await issueTokens({
        userId: row.userId,
        workspaceId: row.workspaceId,
        scopes: row.scopes,
        clientId: client_id,
        clientName,
        familyId,
      });
      return c.json(
        {
          access_token: access.raw,
          token_type: "Bearer",
          expires_in: config.accessTokenTtlSeconds,
          refresh_token: refresh.raw,
          scope: row.scopes.join(" "),
        },
        200,
        { "cache-control": "no-store", pragma: "no-cache" },
      );
    }

    return errorResponse(400, "unsupported_grant_type", "Only authorization_code and refresh_token are supported");
  });

  publicRoutes.post("/oauth/revoke", async (c) => {
    const body = await parseOAuthBody(c);
    const raw = body?.token;
    if (raw) {
      const row = await repos.getMcpTokenByHash(hashSecret(raw));
      if (row) {
        if (row.familyId) await repos.revokeMcpTokenFamily(row.familyId);
        else await repos.revokeMcpToken(row.id, row.userId);
      }
    }
    // RFC 7009: always 200 for unknown tokens.
    return c.body(null, 200, { "cache-control": "no-store" });
  });

  publicRoutes.post("/mcp", async (c) => {
    // Origin allowlist (DNS rebinding / browser cross-origin protection).
    const origin = c.req.header("origin");
    if (origin) {
      let normalized: string | null = null;
      try {
        normalized = new URL(origin).origin;
      } catch {
        normalized = null;
      }
      const allowed = new Set([...config.allowedOrigins, new URL(publicUrl).origin]);
      if (!normalized || !allowed.has(normalized)) {
        logger.warn({ origin, ip: clientIp(c) }, "MCP request rejected: invalid origin");
        return c.json({ jsonrpc: "2.0", error: { code: -32600, message: "Invalid Origin" } }, 403);
      }
    }
    const authHeader = c.req.header("authorization") ?? "";
    const bearer = authHeader.match(/^Bearer\s+(.+)$/i);
    const rawToken = bearer?.[1]?.trim() ?? "";
    if (!rawToken) {
      return c.json({ error: "invalid_token" }, 401, {
        "www-authenticate": wwwAuthenticate(config, { error: "invalid_token" }),
      });
    }
    const authenticated = await authenticateMcpBearer(rawToken, repos, config);
    if (!authenticated) {
      return c.json({ error: "invalid_token" }, 401, {
        "www-authenticate": wwwAuthenticate(config, { error: "invalid_token", description: "Invalid or expired token" }),
      });
    }
    const token = authenticated.token;
    const ip = clientIp(c);
    const userAgent = c.req.header("user-agent")?.slice(0, 500) ?? null;

    let role: Role = "viewer";
    if (token.workspaceId) {
      const member = await repos.getMember(token.workspaceId, token.userId);
      if (!member) {
        return c.json({ error: "forbidden", message: "No longer a member of the token workspace" }, 403);
      }
      role = asRole(member.role);
    }

    if (!mcpLimiter.allow(token.id)) {
      return c.json({ error: "rate_limited" }, 429, { "retry-after": "60" });
    }

    const tokenCtx: McpTokenContext = {
      tokenId: token.id,
      tokenKind: token.kind,
      tokenScopes: token.scopes,
      tokenWorkspaceId: token.workspaceId,
      clientId: token.clientId,
      requestId: randomUUID(),
      workspaceId: token.workspaceId,
      role,
      userId: token.userId,
      tokenName: token.name,
      userAgent,
      ip,
    };
    const authInfo: AuthInfo = {
      token: rawToken,
      clientId: token.id,
      scopes: token.scopes,
      ...(token.expiresAt ? { expiresAt: Math.floor(token.expiresAt.getTime() / 1000) } : {}),
      resource: new URL(publicUrl),
      resourceMetadataUrl: protectedResourceMetadataUrl(config),
      extra: { mcp: tokenCtx },
    };

    if (!token.lastUsedAt || Date.now() - token.lastUsedAt.getTime() > 5 * 60_000) {
      await repos.touchMcpToken(token.id, ip, userAgent).catch(() => undefined);
    }

    const outcome = await concurrency.tryRun(async () => mcpHandler.fetch(c.req.raw, { authInfo }));
    if (!outcome.ran) {
      return c.json({ error: "rate_limited", message: "MCP concurrency limit reached" }, 429, { "retry-after": "1" });
    }
    return outcome.value;
  });

  for (const method of ["GET", "DELETE", "PUT", "PATCH", "HEAD", "OPTIONS"] as const) {
    publicRoutes.on(method, "/mcp", (c) => c.body(null, 405, { allow: "POST" }));
  }

  // ---- management routes (mounted under /v1/mcp after auth middleware) ----

  const managementRoutes = new Hono<AppEnv>();

  function tokenDto(row: McpToken) {
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      workspaceId: row.workspaceId,
      scopes: row.scopes,
      tokenPrefix: row.tokenPrefix,
      clientId: row.clientId,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      lastUsedAt: row.lastUsedAt,
      lastUsedIp: row.lastUsedIp,
      createdAt: row.createdAt,
      active: !row.revokedAt && (!row.expiresAt || row.expiresAt.getTime() > Date.now()),
    };
  }

  managementRoutes.get("/meta", (c) =>
    c.json({
      enabled: true,
      publicUrl,
      issuer,
      scopes: catalog.scopes,
      presets: catalog.presets,
      canManage: canManage(c.get("role")),
    }),
  );

  managementRoutes.get("/tokens", async (c) => {
    const userId = c.get("userId");
    const rows = await repos.listMcpTokensForUser(userId);
    const pats = rows.filter((r) => r.kind === "pat").map(tokenDto);
    const connections = new Map<
      string,
      {
        clientId: string;
        clientName: string | null;
        scopes: string[];
        workspaceIds: Array<string | null>;
        createdAt: string;
        lastUsedAt: string | null;
        tokenCount: number;
      }
    >();
    for (const row of rows) {
      if (row.kind !== "oauth_access" && row.kind !== "oauth_refresh") continue;
      if (row.revokedAt || (row.expiresAt && row.expiresAt.getTime() <= Date.now())) continue;
      if (!row.clientId) continue;
      const existing = connections.get(row.clientId);
      if (existing) {
        existing.tokenCount += 1;
        existing.scopes = [...new Set([...existing.scopes, ...row.scopes])];
        existing.workspaceIds = [...new Set([...existing.workspaceIds, row.workspaceId])];
        if (row.createdAt.toISOString() < existing.createdAt) {
          existing.createdAt = row.createdAt.toISOString();
        }
        if (!existing.lastUsedAt && row.lastUsedAt) existing.lastUsedAt = row.lastUsedAt.toISOString();
        else if (existing.lastUsedAt && row.lastUsedAt && row.lastUsedAt.toISOString() > existing.lastUsedAt) {
          existing.lastUsedAt = row.lastUsedAt.toISOString();
        }
      } else {
        connections.set(row.clientId, {
          clientId: row.clientId,
          clientName: null,
          scopes: [...row.scopes],
          workspaceIds: [row.workspaceId],
          createdAt: row.createdAt.toISOString(),
          lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
          tokenCount: 1,
        });
      }
    }
    for (const conn of connections.values()) {
      const client = await repos.getMcpClient(conn.clientId);
      conn.clientName = client?.name ?? (conn.clientId.startsWith("https://") ? conn.clientId : null);
    }
    return c.json({ tokens: pats, connections: [...connections.values()] });
  });

  const createPatSchema = z
    .object({
      name: z.string().trim().min(1).max(100),
      workspaceId: z.guid().nullable(),
      scopes: z.array(z.string()).min(1).max(50).optional(),
      preset: z.string().min(1).max(100).optional(),
      expiresInDays: z.number().int().min(1).max(3650).default(90),
    })
    .refine((v) => (v.scopes?.length ?? 0) > 0 || v.preset, { message: "scopes or preset is required" });

  managementRoutes.post("/tokens", async (c) => {
    const body = createPatSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    let scopes = body.data.scopes;
    if (!scopes || scopes.length === 0) {
      const preset = catalog.presets.find((p) => p.id === body.data.preset);
      if (!preset) return c.json({ error: "unknown_preset" }, 400);
      scopes = [...preset.scopes];
    }
    const known = new Set(catalog.scopes.map((s) => s.name));
    const unknown = scopes.filter((s) => !known.has(s));
    if (unknown.length > 0) return c.json({ error: "unknown_scopes", unknown }, 400);
    if (body.data.workspaceId) {
      const member = await repos.getMember(body.data.workspaceId, c.get("userId"));
      if (!member) return c.json({ error: "not_a_member" }, 403);
    }
    const expiresAt = new Date(Date.now() + body.data.expiresInDays * 24 * 3600 * 1000);
    const issued = await createStoredMcpToken(repos, {
      userId: c.get("userId"),
      workspaceId: body.data.workspaceId,
      name: body.data.name,
      kind: "pat",
      scopes,
      expiresAt,
      resource: publicUrl,
      userAgent: c.req.header("user-agent")?.slice(0, 500) ?? null,
    });
    await audit(
      c,
      repos,
      "mcp.token.created",
      { type: "mcp_token", id: issued.row.id },
      { name: issued.row.name, scopes, workspaceId: body.data.workspaceId, kind: "pat" },
      { workspaceId: body.data.workspaceId ?? c.get("workspaceId") },
    );
    return c.json({ token: issued.raw, item: tokenDto(issued.row) }, 201);
  });

  managementRoutes.delete("/tokens/:id", async (c) => {
    const parsedId = z.guid().safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "invalid_id" }, 400);
    const id = parsedId.data;
    const row = await repos.getMcpTokenForUser(id, c.get("userId"));
    if (!row) return c.json({ error: "not_found" }, 404);
    const revoked = await repos.revokeMcpToken(id, c.get("userId"));
    if (!revoked) return c.json({ error: "not_found" }, 404);
    await audit(
      c,
      repos,
      "mcp.token.revoked",
      { type: "mcp_token", id },
      { name: row.name, kind: row.kind, scopes: row.scopes },
      { workspaceId: row.workspaceId ?? c.get("workspaceId") },
    );
    return c.json({ revoked: true });
  });

  managementRoutes.delete("/connections", async (c) => {
    const body = z.object({ clientId: z.string().min(1).max(2048) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    const revoked = await repos.revokeMcpClientTokens(c.get("userId"), body.data.clientId);
    if (revoked > 0) {
      await audit(c, repos, "mcp.connection.revoked", { type: "mcp_connection", id: body.data.clientId }, {
        clientId: body.data.clientId,
        revoked,
      });
    }
    return c.json({ revoked });
  });

  managementRoutes.get("/oauth/authorize-info", async (c) => {
    if (!authorizeLimiter.allow(`user:${c.get("userId")}`)) {
      return c.json({ error: "invalid_request", error_description: "Too many requests" }, 429, {
        "cache-control": "no-store",
      });
    }
    const params = readAuthParams({
      response_type: c.req.query("response_type"),
      client_id: c.req.query("client_id"),
      redirect_uri: c.req.query("redirect_uri"),
      scope: c.req.query("scope"),
      state: c.req.query("state"),
      code_challenge: c.req.query("code_challenge"),
      code_challenge_method: c.req.query("code_challenge_method"),
      resource: c.req.query("resource"),
    });
    const validated = await validateAuthorizationRequest(params);
    if (!validated.ok) {
      return c.json(
        { error: validated.error.error, error_description: validated.error.error_description },
        400,
      );
    }
    const req = validated.value;
    const memberships = await repos.listWorkspacesForUser(c.get("userId"));
    const scopeMap = new Map(catalog.scopes.map((s) => [s.name, s]));
    return c.json({
      client: { clientId: req.client.clientId, name: req.client.name },
      redirectUri: req.redirectUri,
      scopes: req.scopes.map((name) => scopeMap.get(name) ?? { name, title: name, description: "", group: "Custom" }),
      state: req.state ?? null,
      presets: catalog.presets,
      workspaces: memberships.map(({ workspace, role }) => ({ id: workspace.id, name: workspace.name, role })),
      defaultWorkspaceId: c.get("workspaceId"),
    });
  });

  const approveSchema = z.object({
    response_type: z.string().optional(),
    client_id: z.string(),
    redirect_uri: z.string(),
    scope: z.string().optional(),
    state: z.string().optional(),
    code_challenge: z.string(),
    code_challenge_method: z.string(),
    resource: z.string(),
    decision: z.enum(["approve", "deny"]),
    workspaceId: z.guid().nullable().optional(),
  });

  managementRoutes.post("/oauth/approve", async (c) => {
    const body = approveSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request", error_description: "Invalid approval body" }, 400);
    const params = readAuthParams(body.data);
    const validated = await validateAuthorizationRequest(params);
    if (!validated.ok) {
      return c.json(
        { error: validated.error.error, error_description: validated.error.error_description },
        400,
      );
    }
    const req = validated.value;
    if (body.data.decision === "deny") {
      const redirectUrl = redirectWithResult(req, {
        error: "access_denied",
        error_description: "The user denied the request",
      });
      await audit(c, repos, "mcp.oauth.denied", { type: "mcp_client", id: req.client.clientId }, {
        clientId: req.client.clientId,
        name: req.client.name,
        scopes: req.scopes,
      });
      return c.json({ redirectUrl });
    }
    let workspaceId: string | null = body.data.workspaceId ?? null;
    if (body.data.workspaceId === undefined) {
      return c.json({ error: "invalid_request", error_description: "workspaceId is required (use null for all workspaces)" }, 400);
    }
    if (workspaceId !== null) {
      const member = await repos.getMember(workspaceId, c.get("userId"));
      if (!member) return c.json({ error: "not_a_member" }, 403);
    } else {
      workspaceId = null;
    }
    const code = generateAuthCode();
    const expiresAt = new Date(Date.now() + 60_000);
    await repos.createMcpAuthCode({
      codeHash: hashSecret(code),
      clientId: req.client.clientId,
      userId: c.get("userId"),
      workspaceId,
      redirectUri: req.redirectUri,
      scopes: req.scopes,
      codeChallenge: req.codeChallenge,
      codeChallengeMethod: "S256",
      resource: req.resource,
      expiresAt,
    });
    const redirectUrl = redirectWithResult(req, { code });
    await audit(
      c,
      repos,
      "mcp.oauth.authorized",
      { type: "mcp_client", id: req.client.clientId },
      {
        clientId: req.client.clientId,
        name: req.client.name,
        scopes: req.scopes,
        workspaceId,
      },
      { workspaceId: workspaceId ?? c.get("workspaceId") },
    );
    return c.json({ redirectUrl });
  });

  return { publicRoutes, managementRoutes };
}
