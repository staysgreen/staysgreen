import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { workspaces } from "./workspaces";

/**
 * MCP (Model Context Protocol) credentials and audit trail.
 *
 * A token is always owned by a user. `workspace_id = NULL` means a
 * multi-workspace token: it can act in any workspace the user currently
 * belongs to (role and scope caps still apply per call). A non-null value
 * pins the token to a single workspace.
 *
 * Only hashes are stored; the plaintext token is returned once at creation.
 */
export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    /** SHA-256 hex of the bearer secret (PAT or OAuth access/refresh token). */
    tokenHash: text("token_hash").notNull(),
    /** Short non-secret prefix for display (e.g. sgmcp_ab12cd34). */
    tokenPrefix: text("token_prefix").notNull(),
    name: text("name").notNull(),
    /** pat | oauth_access | oauth_refresh */
    kind: text("kind").notNull().default("pat"),
    /** Scopes granted to this token (MCP scope names). */
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    /** RFC 8707 resource/audience this token is bound to (always the MCP URL for OAuth tokens). */
    resource: text("resource"),
    /** OAuth client id (DCR/CIMD) for oauth_* tokens. */
    clientId: text("client_id"),
    /** Refresh-token family; reuse detection revokes the whole family. */
    familyId: uuid("family_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    lastUsedIp: text("last_used_ip"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("mcp_tokens_hash_unique").on(table.tokenHash),
    index("mcp_tokens_user_idx").on(table.userId),
    index("mcp_tokens_family_idx").on(table.familyId),
  ],
);

export const mcpClients = pgTable(
  "mcp_clients",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: text("client_id").notNull(),
    name: text("name").notNull(),
    redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method").notNull().default("none"),
    grantTypes: jsonb("grant_types").$type<string[]>().notNull(),
    responseTypes: jsonb("response_types").$type<string[]>().notNull(),
    /** Set when the client id is a Client ID Metadata Document URL (CIMD). */
    metadataUrl: text("metadata_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("mcp_clients_client_id_unique").on(table.clientId)],
);

export const mcpAuthCodes = pgTable(
  "mcp_auth_codes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    codeHash: text("code_hash").notNull(),
    clientId: text("client_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    codeChallenge: text("code_challenge").notNull(),
    codeChallengeMethod: text("code_challenge_method").notNull().default("S256"),
    resource: text("resource").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("mcp_auth_codes_hash_unique").on(table.codeHash),
    index("mcp_auth_codes_client_idx").on(table.clientId),
  ],
);

export const mcpToolCalls = pgTable(
  "mcp_tool_calls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    tokenId: uuid("token_id").references(() => mcpTokens.id, { onDelete: "set null" }),
    toolName: text("tool_name").notNull(),
    clientId: text("client_id"),
    isError: boolean("is_error").notNull().default(false),
    errorCode: text("error_code"),
    durationMs: integer("duration_ms"),
    /** Redacted arguments only — never contains raw secrets. */
    arguments: jsonb("arguments").$type<Record<string, unknown> | null>(),
    requestId: text("request_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("mcp_tool_calls_workspace_created_idx").on(table.workspaceId, table.createdAt),
    index("mcp_tool_calls_token_created_idx").on(table.tokenId, table.createdAt),
  ],
);

export type McpToken = typeof mcpTokens.$inferSelect;
export type NewMcpToken = typeof mcpTokens.$inferInsert;
export type McpClient = typeof mcpClients.$inferSelect;
export type NewMcpClient = typeof mcpClients.$inferInsert;
export type McpAuthCode = typeof mcpAuthCodes.$inferSelect;
export type NewMcpAuthCode = typeof mcpAuthCodes.$inferInsert;
export type McpToolCall = typeof mcpToolCalls.$inferSelect;
export type NewMcpToolCall = typeof mcpToolCalls.$inferInsert;
