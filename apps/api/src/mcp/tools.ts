/**
 * Core MCP tool catalog. Every tool validates input with the same Zod schemas
 * as the REST API and executes through the app's own authenticated REST routes
 * in-process (shared business logic, audit and workspace checks — no network
 * hop, no duplicated drizzle queries).
 */
import { z } from "zod";
import type { Monitor, Workspace } from "@staysgreen/db";
import {
  bulkMonitorActionSchema,
  createIncidentTemplateSchema,
  createIncidentUpdateSchema,
  createMaintenanceWindowSchema,
  createMonitorSchema,
  createNotificationChannelSchema,
  createStatusPageDomainSchema,
  createStatusPageGroupSchema,
  createStatusPageSchema,
  importMonitorsSchema,
  reorderStatusPageGroupsSchema,
  snoozeMonitorSchema,
  updateIncidentSchema,
  updateIncidentTemplateSchema,
  updateMaintenanceWindowSchema,
  updateMonitorSchema,
  updateNotificationChannelSchema,
  updateStatusPageGroupSchema,
  updateStatusPageSchema,
} from "../validation";
import {
  toolError,
  toolSuccess,
  type McpCallContext,
  type McpTokenContext,
  type McpToolDefinition,
  type McpToolResult,
} from "./extension";

export class McpApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "McpApiError";
  }
}

export interface ApiCallOptions {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  formData?: FormData;
}

export interface McpRuntime {
  api<T = unknown>(ctx: McpCallContext, method: string, path: string, opts?: ApiCallOptions): Promise<T>;
  listWorkspaces(
    ctx: Pick<McpTokenContext, "userId" | "tokenWorkspaceId">,
  ): Promise<Array<Pick<Workspace, "id" | "name" | "createdAt"> & { role: string }>>;
  getPushUrl(
    ctx: McpCallContext,
    monitorId: string,
  ): Promise<{
    monitorId: string;
    pushUrl: string;
    startUrl: string;
    finishUrl: string;
    note: string;
  } | null>;
}

const enc = (value: string) => encodeURIComponent(value);

/**
 * Per-tool API spec stored under an enumerable symbol so extensions can clone
 * tools with object spread while the handler remains one shared function
 * (smaller heap, better V8 coverage on the test suite).
 */
const API_SPEC = Symbol("staysgreen.apiToolSpec");

interface ApiToolSpec {
  runtime: McpRuntime;
  method: string;
  path: (input: any, ctx: McpCallContext) => string;
  query?: (input: any) => Record<string, string | number | boolean | undefined>;
  body?: (input: any) => unknown;
  transform?: (data: unknown, input: any) => unknown;
}

async function sharedApiHandler(this: McpToolDefinition, ctx: McpCallContext, input: unknown): Promise<McpToolResult> {
  const spec = (this as unknown as Record<symbol, ApiToolSpec | undefined>)[API_SPEC];
  if (!spec) return toolError("internal_error", "Tool runtime metadata missing.");
  const data = await spec.runtime.api(ctx, spec.method, spec.path(input, ctx), {
    query: spec.query?.(input),
    body: spec.body ? spec.body(input) : undefined,
  });
  return toolSuccess(spec.transform ? spec.transform(data, input) : data);
}

const idSchema = z.object({ id: z.guid() });
const monitorIdSchema = z.object({ monitorId: z.guid() });
const monitorIncidentSchema = z.object({ monitorId: z.guid(), incidentId: z.guid() });

const updateWorkspaceSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    digestEnabled: z.boolean().optional(),
    digestDay: z.number().int().min(0).max(6).optional(),
    retentionDays: z.number().int().min(1).max(3650).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "no fields to update" });

const createInviteSchema = z.object({
  email: z.string().email().max(255),
  role: z.enum(["admin", "member", "viewer"]).default("member"),
});

const roleSchema = z.object({ memberUserId: z.guid(), role: z.enum(["owner", "admin", "member", "viewer"]) });

const logoUploadSchema = z.object({
  statusPageId: z.guid(),
  contentBase64: z.string().min(1).max(3_500_000),
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]),
});

const MONITOR_LOGO_MAX_BYTES = 2 * 1024 * 1024;

type ToolProps<I> = Omit<McpToolDefinition<I>, "handler">;

/**
 * Declarative REST proxy tool: builds a handler that invokes the app's REST
 * route in-process and wraps the JSON response as structured content.
 */
function apiTool<I>(
  runtime: McpRuntime,
  spec: ToolProps<I> & {
    method: string;
    path: (input: I, ctx: McpCallContext) => string;
    query?: (input: I) => Record<string, string | number | boolean | undefined>;
    body?: (input: I) => unknown;
    transform?: (data: unknown, input: I) => unknown;
  },
): McpToolDefinition<I> {
  const { method, path, query, body, transform, ...props } = spec;
  const tool: McpToolDefinition<I> = {
    ...props,
    handler: sharedApiHandler as McpToolDefinition<I>["handler"],
  };
  (tool as unknown as Record<symbol, ApiToolSpec>)[API_SPEC] = {
    runtime,
    method,
    path,
    query,
    body,
    transform,
  };
  return tool;
}

export function createCoreTools(runtime: McpRuntime): McpToolDefinition[] {
  const tools: McpToolDefinition[] = [];

  // ---- account & workspaces ----

  tools.push(
    apiTool(runtime, {
      name: "account_get",
      title: "Get current account",
      description: "Return the authenticated user's profile and active workspace role.",
      inputSchema: z.object({}),
      scopes: ["account:read"],
      workspaceScoped: false,
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/auth/me",
    }),
    apiTool(runtime, {
      name: "account_update_profile",
      title: "Update profile",
      description: "Update the authenticated user's display name.",
      inputSchema: z.object({ name: z.string().trim().min(1).max(100) }),
      scopes: ["account:write"],
      workspaceScoped: false,
      method: "PATCH",
      path: () => "/v1/auth/me",
      body: (input) => input,
    }),
    {
      name: "workspaces_list",
      title: "List accessible workspaces",
      description:
        "List workspaces this token can access (single-workspace tokens only see their bound workspace; multi-workspace tokens see all current memberships with roles).",
      inputSchema: z.object({}),
      scopes: ["workspace:read"],
      workspaceScoped: false,
      annotations: { readOnlyHint: true, idempotentHint: true },
      handler: async (ctx) => toolSuccess({ workspaces: await runtime.listWorkspaces(ctx) }),
    } as McpToolDefinition,
    apiTool(runtime, {
      name: "workspace_get",
      title: "Get workspace",
      description: "Get workspace settings, your role, and effective retention values.",
      inputSchema: z.object({}),
      scopes: ["workspace:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (_input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}`,
    }),
    apiTool(runtime, {
      name: "workspace_update",
      title: "Update workspace settings",
      description: "Update workspace name, weekly digest settings or retention override (admin+).",
      inputSchema: updateWorkspaceSchema,
      scopes: ["workspace:admin"],
      method: "PATCH",
      path: (_input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}`,
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "workspace_delete",
      title: "Delete workspace",
      description: "Permanently delete the workspace and all its data. Requires owner role and typing the exact workspace name.",
      inputSchema: z.object({ name: z.string().trim().min(1).max(100) }),
      scopes: ["workspace:admin", "danger:write"],
      minRole: "owner",
      annotations: { destructiveHint: true, idempotentHint: false },
      confirmation: (_ctx, input) => `Delete workspace "${input.name}" and all its monitors, status pages and members?`,
      method: "DELETE",
      path: (_input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}`,
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "workspace_transfer_ownership",
      title: "Transfer workspace ownership",
      description: "Promote another member to owner and demote the caller to admin. Owner only.",
      inputSchema: z.object({ userId: z.guid() }),
      scopes: ["workspace:admin", "danger:write"],
      minRole: "owner",
      annotations: { destructiveHint: true, idempotentHint: false },
      confirmation: (ctx, input) => `Transfer ownership of workspace ${ctx.workspaceId} to user ${input.userId}?`,
      method: "POST",
      path: (_input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}/transfer-ownership`,
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "members_list",
      title: "List workspace members",
      description: "List workspace members with their roles.",
      inputSchema: z.object({}),
      scopes: ["workspace:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (_input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}/members`,
    }),
    apiTool(runtime, {
      name: "members_update_role",
      title: "Change member role",
      description: "Change a workspace member's role (admin+; owner rules apply).",
      inputSchema: roleSchema,
      scopes: ["workspace:admin", "danger:write"],
      annotations: { destructiveHint: true },
      confirmation: (_ctx, input) => `Change member ${input.memberUserId}'s role to ${input.role}?`,
      method: "PATCH",
      path: (input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}/members/${enc(input.memberUserId)}`,
      body: (input) => ({ role: input.role }),
    }),
    apiTool(runtime, {
      name: "members_remove",
      title: "Remove member",
      description: "Remove a member from the workspace (admin+; owners cannot be removed).",
      inputSchema: z.object({ memberUserId: z.guid() }),
      scopes: ["workspace:admin", "danger:write"],
      annotations: { destructiveHint: true },
      confirmation: (_ctx, input) => `Remove member ${input.memberUserId} from the workspace?`,
      method: "DELETE",
      path: (input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}/members/${enc(input.memberUserId)}`,
    }),
    apiTool(runtime, {
      name: "invites_list",
      title: "List workspace invites",
      description: "List pending/expired/used workspace invites (admin+).",
      inputSchema: z.object({}),
      scopes: ["workspace:admin"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (_input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}/invites`,
    }),
    apiTool(runtime, {
      name: "invites_create",
      title: "Create workspace invite",
      description: "Create an e-mail invite for the workspace (admin+).",
      inputSchema: createInviteSchema,
      scopes: ["workspace:admin"],
      annotations: { idempotentHint: false, openWorldHint: true },
      method: "POST",
      path: (_input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}/invites`,
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "invites_revoke",
      title: "Revoke workspace invite",
      description: "Revoke a pending workspace invite (admin+).",
      inputSchema: z.object({ inviteId: z.guid() }),
      scopes: ["workspace:admin"],
      annotations: { destructiveHint: false, idempotentHint: true },
      method: "DELETE",
      path: (input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}/invites/${enc(input.inviteId)}`,
    }),
    apiTool(runtime, {
      name: "audit_logs_list",
      title: "List audit logs",
      description: "List workspace audit trail entries, newest first (admin role + audit:read scope).",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(100).optional(),
        before: z.string().max(64).optional(),
      }),
      scopes: ["audit:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (_input, ctx) => `/v1/workspaces/${enc(ctx.workspaceId!)}/audit-logs`,
      query: (input) => ({ limit: input.limit, before: input.before }),
    }),
    apiTool(runtime, {
      name: "features_get",
      title: "Get server feature availability",
      description: "Return which optional server integrations are configured (Telegram, e-mail).",
      inputSchema: z.object({}),
      scopes: ["workspace:read"],
      workspaceScoped: false,
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/features",
    }),
  );

  // ---- monitors ----

  tools.push(
    apiTool(runtime, {
      name: "monitors_list",
      title: "List monitors",
      description: "List workspace monitors, optionally including 24h uptime for each.",
      inputSchema: z.object({ includeUptime: z.boolean().optional() }),
      scopes: ["monitors:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/monitors",
      query: (input) => (input.includeUptime ? { include: "uptime" } : {}),
    }),
    apiTool(runtime, {
      name: "monitors_get",
      title: "Get monitor",
      description: "Get a monitor including notification channel ids and maintenance state.",
      inputSchema: idSchema,
      scopes: ["monitors:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (input) => `/v1/monitors/${enc(input.id)}`,
    }),
    apiTool(runtime, {
      name: "monitors_create",
      title: "Create monitor",
      description:
        "Create an HTTP, TCP, ping, SSL, DNS, push, gRPC, WebSocket, WHOIS or SMTP monitor. Uses the same validation rules as the REST API (target formats, type-specific fields including structured HTTP response assertions, failure and response-time thresholds, channel ownership).",
      inputSchema: createMonitorSchema,
      scopes: ["monitors:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: () => "/v1/monitors",
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "monitors_update",
      title: "Update monitor",
      description: "Update monitor fields, failure/response-time thresholds, HTTP request options and response assertions (keyword and structured httpAssertions), status (pause/resume) or notification channels.",
      inputSchema: updateMonitorSchema.extend({ id: z.guid() }),
      scopes: ["monitors:write"],
      annotations: { idempotentHint: true },
      method: "PATCH",
      path: (input) => `/v1/monitors/${enc(input.id)}`,
      body: (input) => {
        const { id: _id, ...patch } = input as { id: string } & Record<string, unknown>;
        return patch;
      },
    }),
    apiTool(runtime, {
      name: "monitors_snooze",
      title: "Snooze monitor alerts",
      description:
        "Temporarily suppress notifications for a monitor (15 minutes to 30 days) with an optional reason. Checks, status, incidents and status pages keep updating; expired snoozes resume automatically.",
      inputSchema: snoozeMonitorSchema.extend({ id: z.guid() }),
      scopes: ["monitors:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: (input) => `/v1/monitors/${enc(input.id)}/snooze`,
      body: (input) => {
        const { id: _id, ...body } = input as { id: string } & Record<string, unknown>;
        return body;
      },
    }),
    apiTool(runtime, {
      name: "monitors_unsnooze",
      title: "Unsnooze monitor alerts",
      description: "Clear a monitor's snooze immediately so notifications resume.",
      inputSchema: idSchema,
      scopes: ["monitors:write"],
      annotations: { idempotentHint: true },
      method: "DELETE",
      path: (input) => `/v1/monitors/${enc(input.id)}/snooze`,
    }),
    apiTool(runtime, {
      name: "monitors_delete",
      title: "Delete monitor",
      description: "Permanently delete a monitor and its checks/incidents (cascades).",
      inputSchema: idSchema,
      scopes: ["monitors:write", "danger:write"],
      annotations: { destructiveHint: true, idempotentHint: true },
      confirmation: (_ctx, input) => `Delete monitor ${input.id} and its history?`,
      method: "DELETE",
      path: (input) => `/v1/monitors/${enc(input.id)}`,
    }),
    apiTool(runtime, {
      name: "monitors_bulk",
      title: "Bulk monitor action",
      description: "Pause, resume or delete up to 100 monitors in one call.",
      inputSchema: bulkMonitorActionSchema,
      scopes: ["monitors:write", "danger:write"],
      annotations: { destructiveHint: true },
      confirmation: (ctx, input) =>
        input.action === "delete" ? `Delete ${input.ids.length} monitor(s) permanently?` : null,
      method: "POST",
      path: () => "/v1/monitors/bulk",
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "monitors_import",
      title: "Import monitors",
      description: "Best-effort import of up to 100 monitor objects (export format v1). Invalid rows are reported individually.",
      inputSchema: importMonitorsSchema,
      scopes: ["monitors:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: () => "/v1/monitors/import",
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "monitors_export",
      title: "Export monitors",
      description: "Export every monitor in the workspace as portable JSON.",
      inputSchema: z.object({}),
      scopes: ["monitors:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/monitors/export",
    }),
    apiTool(runtime, {
      name: "monitors_checks",
      title: "List monitor checks",
      description: "Recent check results for a monitor, optionally limited to a time window (1h, 24h, 7d).",
      inputSchema: z.object({
        monitorId: z.guid(),
        window: z.enum(["1h", "24h", "7d"]).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      scopes: ["monitors:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (input) => `/v1/monitors/${enc(input.monitorId)}/checks`,
      query: (input) => ({ window: input.window, limit: input.limit }),
    }),
    apiTool(runtime, {
      name: "monitors_incidents",
      title: "List monitor incidents",
      description: "Recent incidents for a monitor, newest first.",
      inputSchema: z.object({ monitorId: z.guid(), limit: z.number().int().min(1).max(100).optional() }),
      scopes: ["monitors:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (input) => `/v1/monitors/${enc(input.monitorId)}/incidents`,
      query: (input) => ({ limit: input.limit }),
    }),
    apiTool(runtime, {
      name: "monitors_uptime",
      title: "Get monitor uptime",
      description: "Uptime summary windows (24h/7d/30d) and buckets for a selected window.",
      inputSchema: z.object({
        monitorId: z.guid(),
        window: z.enum(["24h", "7d", "30d"]).optional(),
      }),
      scopes: ["monitors:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (input) => `/v1/monitors/${enc(input.monitorId)}/uptime`,
      query: (input) => ({ window: input.window }),
    }),
    apiTool(runtime, {
      name: "monitors_regenerate_push_token",
      title: "Rotate push token",
      description: "Rotate a push monitor's heartbeat token; the old push URL stops working immediately.",
      inputSchema: idSchema,
      scopes: ["monitors:write", "danger:write"],
      annotations: { destructiveHint: true, idempotentHint: false },
      confirmation: (_ctx, input) => `Rotate the push token for monitor ${input.id}? The old URL will stop working.`,
      method: "POST",
      path: (input) => `/v1/monitors/${enc(input.id)}/regenerate-token`,
    }),
    {
      name: "monitors_get_push_url",
      title: "Get push URL",
      description: "Return the full heartbeat URL (plus start/finish event URLs) for a push monitor. Requires secrets:read and a write-capable workspace role.",
      inputSchema: monitorIdSchema,
      scopes: ["monitors:read", "secrets:read"],
      minRole: "member",
      annotations: { readOnlyHint: true, idempotentHint: true },
      handler: async (ctx, input) => {
        const result = await runtime.getPushUrl(ctx, input.monitorId);
        if (!result) return toolError("not_found", "Push monitor not found.");
        return toolSuccess(result);
      },
    } as McpToolDefinition,
  );

  // ---- incidents ----

  tools.push(
    apiTool(runtime, {
      name: "incidents_acknowledge",
      title: "Acknowledge incident",
      description: "Acknowledge an incident on a monitor (idempotent).",
      inputSchema: monitorIncidentSchema,
      scopes: ["incidents:write"],
      annotations: { idempotentHint: true },
      method: "POST",
      path: (input) => `/v1/monitors/${enc(input.monitorId)}/incidents/${enc(input.incidentId)}/acknowledge`,
    }),
    apiTool(runtime, {
      name: "incidents_update_notes",
      title: "Update incident notes",
      description: "Set or clear the operator notes on an incident.",
      inputSchema: monitorIncidentSchema.extend({ notes: z.string().max(5000).nullable() }),
      scopes: ["incidents:write"],
      annotations: { idempotentHint: true },
      method: "PATCH",
      path: (input) => `/v1/monitors/${enc(input.monitorId)}/incidents/${enc(input.incidentId)}`,
      body: (input) => ({ notes: input.notes }),
    }),
    apiTool(runtime, {
      name: "incidents_update",
      title: "Update incident details",
      description:
        "Set notes, root cause, postmortem (Markdown-safe subset) and mark the postmortem private or public. Public postmortems link from public incident entries to a dedicated page; private ones stay dashboard-only.",
      inputSchema: updateIncidentSchema.extend({ monitorId: z.guid(), incidentId: z.guid() }),
      scopes: ["incidents:write"],
      annotations: { idempotentHint: true },
      method: "PATCH",
      path: (input) => `/v1/monitors/${enc(input.monitorId)}/incidents/${enc(input.incidentId)}`,
      body: (input) => {
        const { monitorId: _m, incidentId: _i, ...patch } = input as Record<string, unknown>;
        return patch;
      },
    }),
    apiTool(runtime, {
      name: "incidents_list_updates",
      title: "List incident updates",
      description: "List the timeline updates of an incident, newest first.",
      inputSchema: monitorIncidentSchema,
      scopes: ["incidents:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (input) => `/v1/monitors/${enc(input.monitorId)}/incidents/${enc(input.incidentId)}/updates`,
    }),
    apiTool(runtime, {
      name: "incidents_add_update",
      title: "Add incident update",
      description: "Append a status update to an incident timeline (investigating/identified/monitoring/resolved).",
      inputSchema: createIncidentUpdateSchema.extend({ monitorId: z.guid(), incidentId: z.guid() }),
      scopes: ["incidents:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: (input) => `/v1/monitors/${enc(input.monitorId)}/incidents/${enc(input.incidentId)}/updates`,
      body: (input) => ({ status: input.status, message: input.message }),
    }),
  );

  // ---- incident update templates ----

  tools.push(
    apiTool(runtime, {
      name: "incident_templates_list",
      title: "List incident update templates",
      description: "List reusable workspace incident update templates.",
      inputSchema: z.object({}),
      scopes: ["incidents:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/incident-templates",
    }),
    apiTool(runtime, {
      name: "incident_templates_suggestions",
      title: "List starter incident templates",
      description: "Built-in starter suggestions for incident update templates (not yet saved in the workspace).",
      inputSchema: z.object({}),
      scopes: ["incidents:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/incident-templates/suggestions",
    }),
    apiTool(runtime, {
      name: "incident_templates_create",
      title: "Create incident update template",
      description: "Create a reusable incident update template (name, defaultStatus, message).",
      inputSchema: createIncidentTemplateSchema,
      scopes: ["incidents:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: () => "/v1/incident-templates",
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "incident_templates_update",
      title: "Update incident update template",
      description: "Update an incident update template's name, defaultStatus or message.",
      inputSchema: updateIncidentTemplateSchema.extend({ id: z.guid() }),
      scopes: ["incidents:write"],
      annotations: { idempotentHint: true },
      method: "PATCH",
      path: (input) => `/v1/incident-templates/${enc(input.id)}`,
      body: (input) => {
        const { id: _id, ...patch } = input as { id: string } & Record<string, unknown>;
        return patch;
      },
    }),
    apiTool(runtime, {
      name: "incident_templates_delete",
      title: "Delete incident update template",
      description: "Delete an incident update template permanently.",
      inputSchema: idSchema,
      scopes: ["incidents:write", "danger:write"],
      annotations: { destructiveHint: true, idempotentHint: true },
      confirmation: (_ctx, input) => `Delete incident template ${input.id}?`,
      method: "DELETE",
      path: (input) => `/v1/incident-templates/${enc(input.id)}`,
    }),
  );

  // ---- maintenance windows ----

  tools.push(
    apiTool(runtime, {
      name: "maintenance_list",
      title: "List maintenance windows",
      description: "List maintenance windows for the workspace.",
      inputSchema: z.object({}),
      scopes: ["maintenance:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/maintenance-windows",
    }),
    apiTool(runtime, {
      name: "maintenance_create",
      title: "Create maintenance window",
      description: "Schedule a maintenance window (ISO 8601 instants, optional recurrence, optional monitorIds).",
      inputSchema: createMaintenanceWindowSchema,
      scopes: ["maintenance:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: () => "/v1/maintenance-windows",
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "maintenance_update",
      title: "Update maintenance window",
      description: "Update a maintenance window's name, times, recurrence or monitor scope.",
      inputSchema: updateMaintenanceWindowSchema.extend({ id: z.guid() }),
      scopes: ["maintenance:write"],
      annotations: { idempotentHint: true },
      method: "PATCH",
      path: (input) => `/v1/maintenance-windows/${enc(input.id)}`,
      body: (input) => {
        const { id: _id, ...patch } = input as { id: string } & Record<string, unknown>;
        return patch;
      },
    }),
    apiTool(runtime, {
      name: "maintenance_delete",
      title: "Delete maintenance window",
      description: "Delete a maintenance window permanently.",
      inputSchema: idSchema,
      scopes: ["maintenance:write", "danger:write"],
      annotations: { destructiveHint: true, idempotentHint: true },
      confirmation: (_ctx, input) => `Delete maintenance window ${input.id}?`,
      method: "DELETE",
      path: (input) => `/v1/maintenance-windows/${enc(input.id)}`,
    }),
  );

  // ---- notification channels ----

  tools.push(
    apiTool(runtime, {
      name: "channels_list",
      title: "List notification channels",
      description: "List notification channels with monitor usage counts. URLs, tokens and secrets are redacted unless secrets:read.",
      inputSchema: z.object({}),
      scopes: ["channels:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/notification-channels",
    }),
    apiTool(runtime, {
      name: "channels_create",
      title: "Create notification channel",
      description:
        "Create a Slack, Telegram, e-mail, webhook, Discord, ntfy, Gotify, Microsoft Teams or PagerDuty notification channel. Secret fields (webhook URLs, tokens, routing keys) are accepted but redacted from responses unless secrets:read.",
      inputSchema: createNotificationChannelSchema,
      scopes: ["channels:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: () => "/v1/notification-channels",
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "channels_update",
      title: "Update notification channel",
      description: "Update a notification channel's name, config or notifyOn preference (type is immutable).",
      inputSchema: updateNotificationChannelSchema.extend({ id: z.guid() }),
      scopes: ["channels:write"],
      annotations: { idempotentHint: true },
      method: "PATCH",
      path: (input) => `/v1/notification-channels/${enc(input.id)}`,
      body: (input) => {
        const { id: _id, ...patch } = input as { id: string } & Record<string, unknown>;
        return patch;
      },
    }),
    apiTool(runtime, {
      name: "channels_delete",
      title: "Delete notification channel",
      description: "Delete a notification channel permanently.",
      inputSchema: idSchema,
      scopes: ["channels:write", "danger:write"],
      annotations: { destructiveHint: true, idempotentHint: true },
      confirmation: (_ctx, input) => `Delete notification channel ${input.id}?`,
      method: "DELETE",
      path: (input) => `/v1/notification-channels/${enc(input.id)}`,
    }),
    apiTool(runtime, {
      name: "channels_test",
      title: "Send test notification",
      description: "Send a test message through a configured notification channel.",
      inputSchema: idSchema,
      scopes: ["channels:write"],
      annotations: { idempotentHint: false, openWorldHint: true },
      method: "POST",
      path: (input) => `/v1/notification-channels/${enc(input.id)}/test`,
    }),
  );

  // ---- status pages ----

  tools.push(
    apiTool(runtime, {
      name: "status_pages_list",
      title: "List status pages",
      description: "List workspace status pages with monitor ids and component groups.",
      inputSchema: z.object({}),
      scopes: ["statuspages:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/status-pages",
    }),
    apiTool(runtime, {
      name: "status_pages_get",
      title: "Get status page",
      description: "Get a status page including monitor ids, groups and branding settings.",
      inputSchema: idSchema,
      scopes: ["statuspages:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (input) => `/v1/status-pages/${enc(input.id)}`,
    }),
    apiTool(runtime, {
      name: "status_pages_create",
      title: "Create status page",
      description: "Create a status page with an optional slug, initial monitorIds, theme and themeMode.",
      inputSchema: createStatusPageSchema,
      scopes: ["statuspages:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: () => "/v1/status-pages",
      body: (input) => input,
    }),
    apiTool(runtime, {
      name: "status_pages_update",
      title: "Update status page",
      description:
        "Update name, monitorIds, component group assignments/order, per-monitor displayName/description overrides, branding colors, announcement banner, upcoming-maintenance toggle, autoAnnounceMaintenance, visual theme (classic|minimal|terminal|cards|warm) or themeMode (system|light|dark).",
      inputSchema: updateStatusPageSchema.extend({ id: z.guid() }),
      scopes: ["statuspages:write"],
      annotations: { idempotentHint: true },
      method: "PATCH",
      path: (input) => `/v1/status-pages/${enc(input.id)}`,
      body: (input) => {
        const { id: _id, ...patch } = input as { id: string } & Record<string, unknown>;
        return patch;
      },
    }),
    apiTool(runtime, {
      name: "status_pages_delete",
      title: "Delete status page",
      description: "Permanently delete a status page, its groups, domains and subscriptions.",
      inputSchema: idSchema,
      scopes: ["statuspages:write", "danger:write"],
      annotations: { destructiveHint: true, idempotentHint: true },
      confirmation: (_ctx, input) => `Delete status page ${input.id} permanently?`,
      method: "DELETE",
      path: (input) => `/v1/status-pages/${enc(input.id)}`,
    }),
    {
      name: "status_pages_upload_logo",
      title: "Upload status page logo",
      description:
        "Upload a base64-encoded logo (PNG, JPEG, WebP or SVG; max 2 MB decoded). Requires R2 storage to be configured.",
      inputSchema: logoUploadSchema,
      scopes: ["statuspages:write"],
      annotations: { idempotentHint: false },
      handler: async (ctx, input) => {
        const normalized = input.contentBase64.replace(/\s+/g, "");
        if (
          normalized.length === 0 ||
          normalized.length % 4 !== 0 ||
          !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)
        ) {
          return toolError("invalid_file", "contentBase64 must be valid base64 (no data URL prefix).");
        }
        const bytes = Buffer.from(normalized, "base64");
        if (bytes.length === 0) return toolError("invalid_file", "Decoded logo is empty.");
        if (bytes.length > MONITOR_LOGO_MAX_BYTES) {
          return toolError("file_too_large", "Logo exceeds the 2 MB decoded size limit.");
        }
        const form = new FormData();
        form.set("file", new File([new Uint8Array(bytes)], "logo", { type: input.mimeType }));
        const data = await runtime.api(ctx, "POST", `/v1/status-pages/${enc(input.statusPageId)}/logo`, {
          formData: form,
        });
        return toolSuccess(data);
      },
    } as McpToolDefinition,
    apiTool(runtime, {
      name: "status_pages_delete_logo",
      title: "Delete status page logo",
      description: "Remove the uploaded logo from a status page.",
      inputSchema: idSchema,
      scopes: ["statuspages:write", "danger:write"],
      annotations: { destructiveHint: true, idempotentHint: true },
      confirmation: (_ctx, input) => `Delete the logo of status page ${input.id}?`,
      method: "DELETE",
      path: (input) => `/v1/status-pages/${enc(input.id)}/logo`,
    }),
    apiTool(runtime, {
      name: "status_pages_domains_list",
      title: "List status page domains",
      description: "List custom domains attached to a status page with verification status.",
      inputSchema: idSchema,
      scopes: ["statuspages:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (input) => `/v1/status-pages/${enc(input.id)}/domains`,
    }),
    apiTool(runtime, {
      name: "status_pages_domains_add",
      title: "Add status page domain",
      description: "Attach a custom domain to a status page (DNS verification still required).",
      inputSchema: createStatusPageDomainSchema.extend({ id: z.guid() }),
      scopes: ["statuspages:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: (input) => `/v1/status-pages/${enc(input.id)}/domains`,
      body: (input) => ({ domain: input.domain }),
    }),
    apiTool(runtime, {
      name: "status_pages_domains_verify",
      title: "Verify status page domain",
      description: "Re-check the DNS TXT ownership record for a custom domain.",
      inputSchema: z.object({ id: z.guid(), domainId: z.guid() }),
      scopes: ["statuspages:write"],
      annotations: { idempotentHint: true, openWorldHint: true },
      method: "POST",
      path: (input) => `/v1/status-pages/${enc(input.id)}/domains/${enc(input.domainId)}/verify`,
    }),
    apiTool(runtime, {
      name: "status_pages_domains_delete",
      title: "Delete status page domain",
      description: "Detach a custom domain from a status page.",
      inputSchema: z.object({ id: z.guid(), domainId: z.guid() }),
      scopes: ["statuspages:write", "danger:write"],
      annotations: { destructiveHint: true, idempotentHint: true },
      confirmation: (_ctx, input) => `Detach custom domain ${input.domainId} from status page ${input.id}?`,
      method: "DELETE",
      path: (input) => `/v1/status-pages/${enc(input.id)}/domains/${enc(input.domainId)}`,
    }),
    apiTool(runtime, {
      name: "status_pages_groups_list",
      title: "List status page groups",
      description: "List component groups of a status page in display order.",
      inputSchema: idSchema,
      scopes: ["statuspages:read"],
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: (input) => `/v1/status-pages/${enc(input.id)}/groups`,
    }),
    apiTool(runtime, {
      name: "status_pages_groups_create",
      title: "Create status page group",
      description: "Create a component group on a status page (appended at the end).",
      inputSchema: createStatusPageGroupSchema.extend({ id: z.guid() }),
      scopes: ["statuspages:write"],
      annotations: { idempotentHint: false },
      method: "POST",
      path: (input) => `/v1/status-pages/${enc(input.id)}/groups`,
      body: (input) => ({ name: input.name }),
    }),
    apiTool(runtime, {
      name: "status_pages_groups_update",
      title: "Update status page group",
      description: "Rename a status page component group.",
      inputSchema: updateStatusPageGroupSchema.extend({ id: z.guid(), groupId: z.guid() }),
      scopes: ["statuspages:write"],
      annotations: { idempotentHint: true },
      method: "PATCH",
      path: (input) => `/v1/status-pages/${enc(input.id)}/groups/${enc(input.groupId)}`,
      body: (input) => ({ name: input.name }),
    }),
    apiTool(runtime, {
      name: "status_pages_groups_delete",
      title: "Delete status page group",
      description: "Delete a status page component group (its monitors become ungrouped).",
      inputSchema: z.object({ id: z.guid(), groupId: z.guid() }),
      scopes: ["statuspages:write", "danger:write"],
      annotations: { destructiveHint: true, idempotentHint: true },
      confirmation: (_ctx, input) => `Delete status page group ${input.groupId}?`,
      method: "DELETE",
      path: (input) => `/v1/status-pages/${enc(input.id)}/groups/${enc(input.groupId)}`,
    }),
    apiTool(runtime, {
      name: "status_pages_groups_reorder",
      title: "Reorder status page groups",
      description: "Set the full display order of component groups (must be a permutation of all group ids).",
      inputSchema: reorderStatusPageGroupsSchema.extend({ id: z.guid() }),
      scopes: ["statuspages:write"],
      annotations: { idempotentHint: true },
      method: "POST",
      path: (input) => `/v1/status-pages/${enc(input.id)}/groups/reorder`,
      body: (input) => ({ groupIds: input.groupIds }),
    }),
  );

  // ---- in-app notifications ----

  tools.push(
    apiTool(runtime, {
      name: "notifications_list",
      title: "List in-app notifications",
      description: "List the authenticated user's in-app notification events, newest first.",
      inputSchema: z.object({
        unread: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        before: z.string().max(64).optional(),
      }),
      scopes: ["notifications:read"],
      workspaceScoped: false,
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/notifications",
      query: (input) => ({ unread: input.unread ? "true" : undefined, limit: input.limit, before: input.before }),
    }),
    apiTool(runtime, {
      name: "notifications_unread_count",
      title: "Unread notification count",
      description: "Return the number of unread in-app notifications.",
      inputSchema: z.object({}),
      scopes: ["notifications:read"],
      workspaceScoped: false,
      annotations: { readOnlyHint: true, idempotentHint: true },
      method: "GET",
      path: () => "/v1/notifications/unread-count",
    }),
    apiTool(runtime, {
      name: "notifications_mark_read",
      title: "Mark notification read",
      description: "Mark one in-app notification as read.",
      inputSchema: idSchema,
      scopes: ["notifications:write"],
      workspaceScoped: false,
      annotations: { idempotentHint: true },
      method: "POST",
      path: (input) => `/v1/notifications/${enc(input.id)}/read`,
    }),
    apiTool(runtime, {
      name: "notifications_mark_all_read",
      title: "Mark all notifications read",
      description: "Mark all of the user's in-app notifications as read.",
      inputSchema: z.object({}),
      scopes: ["notifications:write"],
      workspaceScoped: false,
      annotations: { idempotentHint: true },
      method: "POST",
      path: () => "/v1/notifications/read-all",
    }),
  );

  return tools;
}

/** Used by the runtime to format a push URL without exposing it elsewhere. */
export function formatPushUrl(
  monitor: Pick<Monitor, "id" | "type" | "pushToken">,
  apiBase: string,
): {
  monitorId: string;
  pushUrl: string;
  startUrl: string;
  finishUrl: string;
  note: string;
} | null {
  if (monitor.type !== "push" || !monitor.pushToken) return null;
  const base = apiBase.replace(/\/+$/, "");
  const pushUrl = `${base}/v1/push/${monitor.pushToken}`;
  return {
    monitorId: monitor.id,
    pushUrl,
    startUrl: `${pushUrl}?event=start`,
    finishUrl: `${pushUrl}?event=finish`,
    note: 'Ping pushUrl after a successful single run (GET or POST), or call startUrl when a run begins and finishUrl when it finishes (query params or JSON body {"event":"start"|"finish","msg":"..."}); ?msg= adds an optional operator note (max 500 chars).',
  };
}
