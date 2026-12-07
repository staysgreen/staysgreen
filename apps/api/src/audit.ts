/**
 * Workspace audit trail writer. Mutating route handlers call `audit()` after
 * a successful change; the entry lands in `audit_logs` for the admin-only
 * workspace Activity feed.
 *
 * Fire-and-forget contract: the insert is awaited (so tests and serverless
 * runtimes don't drop it), but any failure is logged via pino and never
 * fails the request — auditing must not break the operation it observes.
 *
 * Extending: new endpoints (e.g. notification channels) only need a new
 * dotted action name — no helper or schema change:
 *
 *   await audit(c, repos, "notification_channel.created",
 *     { type: "notification_channel", id: channel.id }, { name: channel.name });
 */
import type { Context } from "hono";
import pino from "pino";
import type { AppEnv } from "./app";
import type { Repos } from "./repositories";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

export interface AuditTarget {
  /** Coarse kind: "monitor" | "status_page" | "member" | "invite" | "maintenance_window". */
  type: string;
  id?: string | null;
}

export async function audit(
  c: Context<AppEnv>,
  repos: Repos,
  action: string,
  target: AuditTarget | null = null,
  metadata: Record<string, unknown> | null = null,
  // Override for actions recorded against a workspace other than the request
  // context (invite accept joins the invite's workspace).
  opts: { workspaceId?: string } = {},
): Promise<void> {
  try {
    await repos.insertAuditLog({
      workspaceId: opts.workspaceId ?? c.get("workspaceId"),
      userId: c.get("userId"),
      action,
      targetType: target?.type ?? null,
      targetId: target?.id ?? null,
      metadata,
    });
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), action, workspaceId: opts.workspaceId ?? c.get("workspaceId") },
      "audit log write failed",
    );
  }
}
