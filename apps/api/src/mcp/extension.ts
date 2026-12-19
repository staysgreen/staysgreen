/**
 * Public MCP extension contract (apiVersion 1).
 *
 * The core MCP server has no knowledge of billing/plans. A deployment (e.g. the
 * private cloud edition) can add an extension module at `apps/api/src/ee/index.ts`
 * (or inject `extensions` into `createApp`) that:
 *   - contributes new scopes/presets, tools, resources and prompts
 *   - wraps every tool call with middleware (entitlement gates, response shaping)
 *   - transforms tool/resource/prompt listings per request
 *
 * Security wrappers (token auth, workspace resolution, scope/role checks, rate
 * limiting, audit) live outside extension middleware and cannot be bypassed.
 */
import type { CallToolResult, InputRequiredResult } from "@modelcontextprotocol/server";
import type { Database } from "@staysgreen/db";
import type { Logger } from "pino";
import type { z } from "zod";
import type { Env } from "../env";
import type { Repos } from "../repositories";
import type { Role } from "../roles";
import type { McpScopeDefinition, McpScopePreset } from "./scopes";

export type McpToolResult = CallToolResult | InputRequiredResult;

export interface McpTokenContext {
  tokenId: string;
  tokenKind: string;
  tokenScopes: string[];
  /** null = multi-workspace token. */
  tokenWorkspaceId: string | null;
  clientId: string | null;
  requestId: string;
  /** The active workspace for this call (null only for non-workspace-scoped calls). */
  workspaceId: string | null;
  /** The caller's role in the active workspace (viewer when no workspace context). */
  role: Role;
  userId: string;
  tokenName?: string;
  userAgent?: string | null;
  ip?: string | null;
}

export interface McpCallContext extends McpTokenContext {
  /** Resolved workspace id (non-null for workspace-scoped tool invocations). */
  workspaceId: string | null;
}

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolDefinition<Input = any> {
  name: string;
  title?: string;
  description: string;
  inputSchema: z.ZodType<Input>;
  /** Optional output schema; when omitted structuredContent is still returned. */
  outputSchema?: z.ZodType;
  /** Every listed scope is required (write implies matching read). */
  scopes: string[];
  /** Optional extra role floor (actual workspace role is checked too). */
  minRole?: Role;
  /** Defaults to true: tool needs a resolved workspace and gets `workspaceId` for multi-workspace tokens. */
  workspaceScoped?: boolean;
  annotations?: McpToolAnnotations;
  _meta?: Record<string, unknown>;
  /**
   * Optional description of the destructive action shown in the confirmation
   * prompt. Return null to skip confirmation for this invocation (e.g. bulk
   * pause vs bulk delete). Destructive tools without this callback use a
   * generic confirmation message.
   */
  confirmation?: (ctx: McpCallContext, input: Input) => string | null;
  handler: (ctx: McpCallContext, input: Input) => Promise<McpToolResult> | McpToolResult;
}

export interface McpResourceDefinition {
  name: string;
  uri: string;
  title?: string;
  description?: string;
  mimeType?: string;
  read: (ctx: McpTokenContext) => Promise<{ text: string; mimeType?: string }> | { text: string; mimeType?: string };
}

export interface McpPromptDefinition {
  name: string;
  title?: string;
  description?: string;
  argsSchema?: z.ZodType;
  handler: (
    ctx: McpTokenContext,
    args: Record<string, unknown>,
  ) => Promise<{ messages: Array<{ role: "user" | "assistant"; content: { type: "text"; text: string } }> }>;
}

export interface McpScopeContribution {
  name: string;
  title?: string;
  description?: string;
  group?: string;
}

export interface McpScopePresetContribution {
  id: string;
  title: string;
  description: string;
  scopes: string[];
}

export type McpToolMiddleware = (
  ctx: McpCallContext,
  call: { name: string; arguments: unknown },
  next: () => Promise<McpToolResult>,
) => Promise<McpToolResult>;

export interface McpExtension {
  apiVersion: 1;
  name: string;
  scopes?: McpScopeContribution[];
  scopePresets?: McpScopePresetContribution[];
  tools?: McpToolDefinition[];
  resources?: McpResourceDefinition[];
  prompts?: McpPromptDefinition[];
  middleware?: McpToolMiddleware[];
  transformTool?: (
    ctx: McpTokenContext,
    tool: McpToolDefinition,
  ) => Promise<McpToolDefinition | null> | McpToolDefinition | null;
  transformResource?: (
    ctx: McpTokenContext,
    resource: McpResourceDefinition,
  ) => Promise<McpResourceDefinition | null> | McpResourceDefinition | null;
  transformPrompt?: (
    ctx: McpTokenContext,
    prompt: McpPromptDefinition,
  ) => Promise<McpPromptDefinition | null> | McpPromptDefinition | null;
}

export interface AppExtensions {
  mcp?: McpExtension[];
}

export interface ExtensionInitContext {
  db: Database;
  repos: Repos;
  env: Env;
  logger: Logger;
}

export type StaysGreenExtensionModule = {
  default: (ctx: ExtensionInitContext) => Promise<AppExtensions> | AppExtensions;
};

export interface ToolErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/** Builds a successful MCP tool result with structured + text content. */
export function toolSuccess(data: unknown, text?: string): CallToolResult {
  const result: Record<string, unknown> = {
    content: [{ type: "text", text: text ?? JSON.stringify(data) }],
  };
  if (data !== undefined) result.structuredContent = data;
  return result as unknown as CallToolResult;
}

/**
 * Builds a standard tool execution error. Errors are NOT protocol errors: the
 * model sees `isError: true` and the JSON error envelope as text content, so it
 * can explain/retry. `structuredContent` is intentionally omitted so tools with
 * an output schema never receive invalid structured data.
 */
export function toolError(code: string, message: string, details?: unknown): CallToolResult {
  const envelope: ToolErrorEnvelope = {
    error: { code, message, ...(details === undefined ? {} : { details }) },
  };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(envelope) }],
  } as CallToolResult;
}

export function toolErrorEnvelope(code: string, message: string, details?: unknown): ToolErrorEnvelope {
  return { error: { code, message, ...(details === undefined ? {} : { details }) } };
}

/** Extracts the error object from a tool error result, if any. */
export function parseToolError(result: McpToolResult): ToolErrorEnvelope["error"] | null {
  if (!("isError" in result) || !result.isError) return null;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;
  const first = content[0] as { type?: unknown; text?: unknown } | undefined;
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  try {
    const parsed = JSON.parse(first.text) as ToolErrorEnvelope;
    if (parsed && typeof parsed.error?.code === "string") return parsed.error;
  } catch {
    // ignore non-JSON error content
  }
  return null;
}
