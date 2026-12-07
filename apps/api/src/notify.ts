/**
 * In-app notification center fan-out ("bell"). Modeled on audit(): awaited
 * but fire-and-forget by policy — a failed write is warn-logged and never
 * fails the request that triggered it.
 *
 * Recipients are every workspace member EXCEPT the acting user; the system
 * actor path (incident open/resolve from the monitor worker) fans out to all
 * members via insertUserEventsForWorkspace() in @staysgreen/db instead.
 */
import type { Context } from "hono";
import pino from "pino";
import type { NewUserEvent } from "@staysgreen/db";
import type { AppEnv } from "./app";
import type { Repos } from "./repositories";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

/**
 * Recipients cap per fanned-out event — mirrors the worker path
 * (USER_EVENT_RECIPIENT_CAP in packages/db ops) and guards huge workspaces
 * from an unbounded fan-out while keeping the fire-and-forget write cheap.
 */
export const NOTIFY_RECIPIENT_CAP = 100;

export interface NotifyEvent {
  /** Dotted event name, e.g. "invite.accepted", "maintenance.created". */
  type: string;
  title: string;
  body?: string | null;
  /** Dashboard-relative path the recipient can act on (e.g. "/workspaces"). */
  link?: string | null;
}

/**
 * Fans `event` out to every member of the workspace except the actor.
 * The workspace defaults to the request context (invite acceptance passes
 * the invite's workspace explicitly, like audit()). Never throws: on
 * failure it warn-logs and the caller's response proceeds.
 */
export async function notify(
  c: Context<AppEnv>,
  repos: Repos,
  event: NotifyEvent,
  opts: {
    workspaceId?: string;
    excludeUserId?: string | null;
    /** Target a single user instead of the whole workspace (e.g. the member whose role changed). */
    onlyUserId?: string;
  } = {},
): Promise<void> {
  const workspaceId = opts.workspaceId ?? c.get("workspaceId");
  if (!workspaceId) return;
  try {
    let recipients: string[];
    if (opts.onlyUserId) {
      recipients = [opts.onlyUserId];
    } else {
      recipients = (await repos.listMemberUserIds(workspaceId, opts.excludeUserId ?? c.get("userId"))).slice(
        0,
        NOTIFY_RECIPIENT_CAP,
      );
    }
    if (recipients.length === 0) return;
    const rows: NewUserEvent[] = recipients.map((userId) => ({
      userId,
      workspaceId,
      type: event.type,
      title: event.title,
      body: event.body ?? null,
      link: event.link ?? null,
    }));
    await repos.insertUserEvents(rows);
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), type: event.type, workspaceId },
      "notification fan-out failed",
    );
  }
}
