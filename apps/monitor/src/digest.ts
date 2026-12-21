/**
 * Weekly uptime digest: a once-a-day scheduler task alongside the check
 * loop. On the workspace's configured weekday, after DIGEST_HOUR_UTC, it
 * e-mails every member a per-monitor uptime summary for the covered week.
 *
 * Idempotence: each (workspace, period) send is claimed in
 * workspace_digests (UNIQUE) BEFORE the e-mail goes out and stamped
 * sent_at after — a worker restart never re-sends a period. Failed sends
 * release the claim so the next tick retries; claims orphaned by a crash
 * are cleared after 30 minutes.
 *
 * Self-host friendly: with SMTP_HOST unset the mailer is null and the task
 * warns once and does nothing.
 */
import pino from "pino";
import type { Mailer } from "@staysgreen/mailer";
import { sendEmail } from "@staysgreen/mailer";
import {
  addEmailSuppression,
  claimDigest,
  deleteStaleDigestClaims,
  digestPeriodStart,
  findSuppressedEmails,
  getMonitorUptime7d,
  isDigestDue,
  listDueDigestWorkspaces,
  listWorkspaceIncidentsSince,
  listWorkspaceMemberEmails,
  listWorkspaceMonitors,
  normalizeEmailAddress,
  releaseDigestClaim,
  setDigestSentAt,
  type Db,
} from "@staysgreen/db";
import {
  digestEmailMessage,
  type DigestIncidentRow,
  type DigestMonitorRow,
} from "./digest-email";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

/** Minute interval between digest scans. */
const SCAN_INTERVAL_MS = 5 * 60_000;
/** Claims older than this without sent_at are treated as crashed. */
const STALE_CLAIM_MS = 30 * 60_000;

/**
 * Injectable digest operations — the default calls the real db queries;
 * tests substitute in-memory fakes (no Postgres locally).
 */
export interface DigestOps {
  deleteStale(db: Db, staleBefore: Date): Promise<number>;
  listDue(db: Db, periodStart: Date): Promise<Array<{ id: string; name: string; digestDay: number }>>;
  claim(db: Db, workspaceId: string, periodStart: Date): Promise<boolean>;
  markSent(db: Db, workspaceId: string, periodStart: Date): Promise<void>;
  release(db: Db, workspaceId: string, periodStart: Date): Promise<void>;
  monitors(db: Db, workspaceId: string): Promise<Array<{ id: string; name: string; status: string }>>;
  uptime7d(db: Db, monitorId: string): Promise<number | null>;
  incidentsSince(db: Db, workspaceId: string, since: Date): Promise<DigestIncidentRow[]>;
  recipientEmails(db: Db, workspaceId: string): Promise<string[]>;
  /** Which of the recipients are suppressed in the workspace (normalized). */
  suppressedEmails?: (db: Db, workspaceId: string, emails: string[]) => Promise<string[]>;
  /** Auto-suppression hook for clear SMTP hard bounces. */
  addSuppression?: (db: Db, workspaceId: string, email: string, reason: string) => Promise<void>;
}

export const realDigestOps: DigestOps = {
  deleteStale: (db, staleBefore) => deleteStaleDigestClaims(db, staleBefore),
  listDue: (db, periodStart) => listDueDigestWorkspaces(db, periodStart),
  claim: (db, workspaceId, periodStart) => claimDigest(db, workspaceId, periodStart),
  markSent: (db, workspaceId, periodStart) => setDigestSentAt(db, workspaceId, periodStart),
  release: (db, workspaceId, periodStart) => releaseDigestClaim(db, workspaceId, periodStart),
  monitors: (db, workspaceId) => listWorkspaceMonitors(db, workspaceId),
  uptime7d: (db, monitorId) => getMonitorUptime7d(db, monitorId),
  incidentsSince: (db, workspaceId, since) => listWorkspaceIncidentsSince(db, workspaceId, since),
  recipientEmails: (db, workspaceId) => listWorkspaceMemberEmails(db, workspaceId),
  suppressedEmails: async (db, workspaceId, emails) => [
    ...(await findSuppressedEmails(db, workspaceId, emails)),
  ],
  addSuppression: async (db, workspaceId, email, reason) => {
    await addEmailSuppression(db, { workspaceId, email, reason, createdBy: null });
  },
};

export interface DigestDeps {
  db: Db;
  /** null = SMTP not configured → the task warns once and stays idle. */
  mailer: Mailer | null;
  /** First send hour of the day, UTC 0–23 (env DIGEST_HOUR_UTC, default 9). */
  hourUtc: number;
  logger?: pino.Logger;
  ops?: DigestOps;
}

export function createDigestRunner(deps: DigestDeps): (now?: Date) => Promise<number> {
  const log = deps.logger ?? logger;
  const ops = deps.ops ?? realDigestOps;
  let smtpWarned = false;

  return async (now: Date = new Date()): Promise<number> => {
    if (!deps.mailer) {
      if (!smtpWarned) {
        log.warn("SMTP_HOST not set — weekly digest e-mails disabled");
        smtpWarned = true;
      }
      return 0;
    }
    // nothing can be due before the send hour
    if (now.getUTCHours() < deps.hourUtc) return 0;
    const periodStart = digestPeriodStart(now);

    // recover claims abandoned by a crashed worker before listing due work
    const stale = await ops.deleteStale(deps.db, new Date(now.getTime() - STALE_CLAIM_MS));
    if (stale > 0) log.warn({ stale }, "stale digest claims released");

    const candidates = await ops.listDue(deps.db, periodStart);
    // weekday matching per workspace (pure, fake-clock testable)
    const due = candidates.filter((ws) => isDigestDue(now, ws.digestDay, deps.hourUtc));
    let sent = 0;

    for (const workspace of due) {
      const claimed = await ops.claim(deps.db, workspace.id, periodStart);
      if (!claimed) continue; // already sent or claimed by another worker
      try {
        await sendWorkspaceDigest(deps, ops, workspace, periodStart);
        await ops.markSent(deps.db, workspace.id, periodStart);
        sent++;
        log.info({ workspaceId: workspace.id, periodStart: periodStart.toISOString() }, "weekly digest sent");
      } catch (err) {
        await ops.release(deps.db, workspace.id, periodStart);
        log.error(
          { workspaceId: workspace.id, err: err instanceof Error ? err.message : String(err) },
          "weekly digest failed — claim released for retry",
        );
      }
    }
    return sent;
  };
}

async function sendWorkspaceDigest(
  deps: DigestDeps,
  ops: DigestOps,
  workspace: { id: string; name: string },
  periodStart: Date,
): Promise<void> {
  const log = deps.logger ?? logger;
  const monitorRows = await ops.monitors(deps.db, workspace.id);
  const monitors: DigestMonitorRow[] = await Promise.all(
    monitorRows.map(async (m) => ({
      name: m.name,
      status: m.status as DigestMonitorRow["status"],
      uptime7d: await ops.uptime7d(deps.db, m.id),
    })),
  );
  const incidents = await ops.incidentsSince(deps.db, workspace.id, periodStart);
  const allRecipients = await ops.recipientEmails(deps.db, workspace.id);
  const suppressed = new Set(
    ops.suppressedEmails
      ? (await ops.suppressedEmails(deps.db, workspace.id, allRecipients)).map(normalizeEmailAddress)
      : [],
  );
  const recipients = allRecipients.filter((email) => !suppressed.has(normalizeEmailAddress(email)));
  if (suppressed.size > 0) {
    log.info(
      { workspaceId: workspace.id, suppressed: allRecipients.length - recipients.length },
      "digest skipped suppressed recipients",
    );
  }

  const message = digestEmailMessage({
    workspaceName: workspace.name,
    periodStart,
    monitors,
    incidents,
  });

  if (recipients.length === 0) {
    log.warn({ workspaceId: workspace.id }, "digest has no recipients — marking as sent");
    return;
  }

  let failures = 0;
  for (const to of recipients) {
    // sendEmail never throws; !ok = SMTP failure (logged, digest still marked)
    const result = await sendEmail(deps.mailer!, to, message);
    if (!result.ok) {
      failures++;
      log.warn(
        { to, workspaceId: workspace.id, error: result.error },
        "digest e-mail could not be sent",
      );
      if (result.hardBounce && ops.addSuppression) {
        try {
          await ops.addSuppression(deps.db, workspace.id, normalizeEmailAddress(to), "hard_bounce");
        } catch (err) {
          log.warn(
            { to, workspaceId: workspace.id, err: err instanceof Error ? err.message : String(err) },
            "digest hard-bounce auto-suppression failed",
          );
        }
      }
    }
  }
  if (failures > 0) {
    log.warn({ workspaceId: workspace.id, failures }, "some digest e-mails failed");
  }
}

/** Interval-driven digest scanner; returns a stop() for graceful shutdown. */
export function startDigestScheduler(
  deps: DigestDeps,
  options?: { scanIntervalMs?: number },
): { stop(): void } {
  const run = createDigestRunner(deps);
  const timer = setInterval(
    () =>
      void run()
        .catch((err) =>
          logger.error({ err: err instanceof Error ? err.message : String(err) }, "digest tick failed"),
        ),
    options?.scanIntervalMs ?? SCAN_INTERVAL_MS,
  );
  void run(); // first scan immediately
  return { stop: () => clearInterval(timer) };
}
