import {
  index,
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
 * Scoped personal access tokens for the REST API.
 *
 * Tokens are owned by a user and carry a subset of the compact REST scope
 * vocabulary (see apps/api/src/api-tokens.ts). `workspace_id = NULL` allows
 * every workspace the user currently belongs to; a non-null value pins the
 * token to that single workspace.
 *
 * Only the SHA-256 hash is stored — the plaintext token (`sg_pat_...`) is
 * returned exactly once at creation time. `token_prefix` is a short,
 * non-secret display label (e.g. `sg_pat_ab12cd34`).
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    /** SHA-256 hex of the full bearer token. */
    tokenHash: text("token_hash").notNull(),
    /** Non-secret display prefix (sg_pat_ + 8 random characters). */
    tokenPrefix: text("token_prefix").notNull(),
    name: text("name").notNull(),
    /** REST scope names granted to this token. */
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    lastUsedIp: text("last_used_ip"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("api_tokens_hash_unique").on(table.tokenHash),
    index("api_tokens_user_idx").on(table.userId),
    index("api_tokens_workspace_idx").on(table.workspaceId),
  ],
);

export type ApiToken = typeof apiTokens.$inferSelect;
export type NewApiToken = typeof apiTokens.$inferInsert;
