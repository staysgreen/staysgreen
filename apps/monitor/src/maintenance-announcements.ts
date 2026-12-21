/**
 * Automatic maintenance-window announcements.
 *
 * On each scheduler tick the worker:
 *  1. finds maintenance windows currently inside an active occurrence and
 *     inserts a notice row for (window, occurrence). The unique key makes
 *     this idempotent across workers and weekly occurrences; only the worker
 *     whose insert returned a row publishes/sends the start announcement.
 *  2. finds unresolved notices whose occurrence ended and atomically stamps
 *     resolved_at; only the winning worker publishes/sends the end notice.
 *
 * Public status pages, history and RSS feeds read the notice rows (opted in
 * per page via autoAnnounceMaintenance); subscriber e-mails go to confirmed
 * subscribers of those opted-in pages.
 */
import {
  currentMaintenanceOccurrence,
  insertMaintenanceNoticeIfNew,
  listActiveMaintenanceWindows,
  listMaintenanceNoticesDueEnd,
  resolveMaintenanceNotice,
  type Db,
  type MaintenanceNotice,
  type MaintenanceWindow,
} from "@staysgreen/db";
import type pino from "pino";

export type MaintenanceWindowRef = Pick<MaintenanceWindow, "id" | "workspaceId" | "monitorIds">;

export interface MaintenanceAnnouncementDeps {
  db: Db;
  /** Called only for a newly created start notice (once per occurrence). */
  onStarted?: (input: { window: MaintenanceWindowRef; notice: MaintenanceNotice }) => Promise<void>;
  /** Called only when this worker won the atomic resolve update (once per occurrence). */
  onEnded?: (input: { window: MaintenanceWindowRef; notice: MaintenanceNotice }) => Promise<void>;
  logger?: pino.Logger;
  /** Clock injection for tests; defaults to now. */
  now?: () => Date;
}

export interface MaintenanceAnnouncementResult {
  started: number;
  ended: number;
}

export async function processMaintenanceAnnouncements(
  deps: MaintenanceAnnouncementDeps,
): Promise<MaintenanceAnnouncementResult> {
  const now = deps.now?.() ?? new Date();
  let started = 0;
  let ended = 0;

  const activeWindows = await listActiveMaintenanceWindows(deps.db, now);
  for (const window of activeWindows) {
    const occurrence = currentMaintenanceOccurrence(window, now);
    if (!occurrence) continue;
    const notice = await insertMaintenanceNoticeIfNew(deps.db, {
      windowId: window.id,
      occurrenceStartsAt: occurrence.startsAt,
      occurrenceEndsAt: occurrence.endsAt,
      name: window.name,
    });
    if (!notice) continue; // another worker or an earlier tick announced it
    started++;
    deps.logger?.info(
      { windowId: window.id, noticeId: notice.id, startsAt: occurrence.startsAt.toISOString() },
      "maintenance start announcement published",
    );
    if (deps.onStarted) {
      try {
        await deps.onStarted({
          window: { id: window.id, workspaceId: window.workspaceId, monitorIds: window.monitorIds },
          notice,
        });
      } catch (err) {
        deps.logger?.warn(
          {
            windowId: window.id,
            noticeId: notice.id,
            err: err instanceof Error ? err.message : String(err),
          },
          "maintenance start subscriber notification failed",
        );
      }
    }
  }

  const dueEnds = await listMaintenanceNoticesDueEnd(deps.db, now);
  for (const { notice, window } of dueEnds) {
    const resolved = await resolveMaintenanceNotice(deps.db, notice.id, now);
    if (!resolved) continue; // another worker resolved it first
    ended++;
    deps.logger?.info(
      { windowId: window.id, noticeId: notice.id },
      "maintenance end announcement published",
    );
    if (deps.onEnded) {
      try {
        await deps.onEnded({ window, notice: resolved });
      } catch (err) {
        deps.logger?.warn(
          {
            windowId: window.id,
            noticeId: notice.id,
            err: err instanceof Error ? err.message : String(err),
          },
          "maintenance end subscriber notification failed",
        );
      }
    }
  }

  return { started, ended };
}
