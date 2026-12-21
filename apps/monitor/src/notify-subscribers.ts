/**
 * Public status-page subscriber notifications (incident open/resolve).
 *
 * On every incident transition, the processor fans out to the CONFIRMED
 * (and not-unsubscribed, non-suppressed) subscribers of every status page
 * that contains the monitor — one e-mail per (subscriber, page) with the page
 * link, List-Unsubscribe headers and a per-subscription unsubscribe link.
 *
 * Self-host friendly: with SMTP_HOST unset the mailer is null and nothing
 * is sent (one warn, like the weekly digest); subscriptions themselves are
 * still accepted and confirmed by the API. Without STATUSPAGE_PUBLIC_URL
 * the e-mails would have no clickable links, so sends are skipped for the
 * same reason.
 */
import pino from "pino";
import type { Mailer } from "@staysgreen/mailer";
import {
  addEmailSuppression,
  isEmailSuppressed,
  listConfirmedSubscribersForMaintenance,
  listConfirmedSubscribersForMonitor,
  normalizeEmailAddress,
  type Db,
  type SubscriberTarget,
} from "@staysgreen/db";
import {
  publicPageUrl,
  sendEmail,
  subscriberIncidentEmailMessage,
  subscriberMaintenanceEmailMessage,
  subscriptionUrl,
} from "@staysgreen/mailer";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

export interface SubscriberNotifierDeps {
  db: Db;
  /** null = SMTP not configured → warn once and never send. */
  mailer: Mailer | null;
  /** Public base URL of the statuspage app (STATUSPAGE_PUBLIC_URL); null → no links → sends skipped. */
  publicUrlBase: string | null;
  /** Injectable for tests; defaults to the joined subscribers×pages query. */
  lookup?: (monitorId: string) => Promise<SubscriberTarget[]>;
  /** Injectable suppression check; defaults to the workspace suppression table. */
  isSuppressed?: (workspaceId: string, email: string) => Promise<boolean>;
  /** Injectable auto-suppression hook (clear SMTP hard bounce). */
  addSuppression?: (workspaceId: string, email: string, reason: string) => Promise<void>;
  logger?: pino.Logger;
}

export type SubscriberNotifier = (
  monitor: { id: string; name: string },
  event: "opened" | "resolved",
  outcomeError: string | null,
  kind?: "availability" | "performance",
) => Promise<void>;

export function createSubscriberNotifier(deps: SubscriberNotifierDeps): SubscriberNotifier {
  const log = deps.logger ?? logger;
  const lookup = deps.lookup ?? ((monitorId) => listConfirmedSubscribersForMonitor(deps.db, monitorId));
  const isSuppressed =
    deps.isSuppressed ?? ((workspaceId, email) => isEmailSuppressed(deps.db, workspaceId, email));
  const addSuppression =
    deps.addSuppression ??
    (async (workspaceId, email, reason) => {
      await addEmailSuppression(deps.db, { workspaceId, email, reason, createdBy: null });
    });
  let smtpWarned = false;
  let noBaseUrlWarned = false;

  return async (monitor, event, outcomeError, kind) => {
    if (!deps.mailer) {
      if (!smtpWarned) {
        log.warn("SMTP_HOST not set — status page subscriber notifications disabled");
        smtpWarned = true;
      }
      return;
    }
    if (!deps.publicUrlBase) {
      // Without a public base URL the e-mail would have no working links —
      // skip (subscriptions still flow through the API; self-host note).
      if (!noBaseUrlWarned) {
        log.warn("STATUSPAGE_PUBLIC_URL not set — subscriber incident e-mails have no links, sending skipped");
        noBaseUrlWarned = true;
      }
      return;
    }
    const targets: SubscriberTarget[] = await lookup(monitor.id);
    await Promise.all(
      targets.map((target) =>
        notifyOne(
          { mailer: deps.mailer!, base: deps.publicUrlBase!, log, isSuppressed, addSuppression },
          target,
          monitor,
          event,
          outcomeError,
          kind,
        ),
      ),
    );
  };
}

async function notifyOne(
  ctx: {
    mailer: Mailer;
    base: string;
    log: pino.Logger;
    isSuppressed: (workspaceId: string, email: string) => Promise<boolean>;
    addSuppression: (workspaceId: string, email: string, reason: string) => Promise<void>;
  },
  target: SubscriberTarget,
  monitor: { id: string; name: string },
  event: "opened" | "resolved",
  outcomeError: string | null,
  kind?: "availability" | "performance",
): Promise<void> {
  if (
    target.workspaceId &&
    (await ctx.isSuppressed(target.workspaceId, target.email))
  ) {
    ctx.log.debug?.({ email: target.email, statusPageId: target.statusPageId }, "subscriber e-mail skipped (suppressed)");
    return;
  }
  const unsubscribeUrl = subscriptionUrl(ctx.base, target.token, "unsubscribe");
  const pageUrl = publicPageUrl(ctx.base, target.slug);
  const message = subscriberIncidentEmailMessage({
    pageName: target.pageName,
    pageUrl,
    monitorName: monitor.name,
    event,
    error: outcomeError,
    unsubscribeUrl,
    kind,
  });
  const result = await sendEmail(ctx.mailer, target.email, message);
  if (!result.ok) {
    ctx.log.warn(
      { to: target.email, slug: target.slug, monitorId: monitor.id, error: result.error },
      "subscriber incident e-mail could not be sent",
    );
    if (result.hardBounce && target.workspaceId) {
      try {
        await ctx.addSuppression(target.workspaceId, normalizeEmailAddress(target.email), "hard_bounce");
      } catch (err) {
        ctx.log.warn(
          { to: target.email, err: err instanceof Error ? err.message : String(err) },
          "subscriber hard-bounce auto-suppression failed",
        );
      }
    }
  }
}


/** What the maintenance notifier needs from a window and its notice row. */
export interface MaintenanceWindowRef {
  id: string;
  workspaceId: string;
  monitorIds: string[] | null;
}

export interface MaintenanceNoticeRef {
  id: string;
  name: string;
  occurrenceStartsAt: Date;
  occurrenceEndsAt: Date;
}

export interface MaintenanceSubscriberNotifierDeps {
  db: Db;
  mailer: Mailer | null;
  publicUrlBase: string | null;
  /** Injectable for tests; defaults to the opted-in pages × subscribers query. */
  lookup?: (window: MaintenanceWindowRef) => Promise<SubscriberTarget[]>;
  /** Injectable suppression check; defaults to the workspace suppression table. */
  isSuppressed?: (workspaceId: string, email: string) => Promise<boolean>;
  /** Injectable auto-suppression hook (clear SMTP hard bounce). */
  addSuppression?: (workspaceId: string, email: string, reason: string) => Promise<void>;
  logger?: pino.Logger;
}

export type MaintenanceSubscriberNotifier = (
  window: MaintenanceWindowRef,
  notice: MaintenanceNoticeRef,
  event: "started" | "completed",
) => Promise<void>;

/**
 * Maintenance start/completion fan-out: one e-mail per confirmed subscriber
 * per opted-in status page (autoAnnounceMaintenance = true) affected by the
 * window. The caller runs this only for the worker that won the idempotent
 * notice insert/resolve, so each occurrence notifies once.
 */
export function createMaintenanceSubscriberNotifier(
  deps: MaintenanceSubscriberNotifierDeps,
): MaintenanceSubscriberNotifier {
  const log = deps.logger ?? logger;
  const lookup =
    deps.lookup ?? ((window: MaintenanceWindowRef) => listConfirmedSubscribersForMaintenance(deps.db, window));
  const isSuppressed =
    deps.isSuppressed ?? ((workspaceId, email) => isEmailSuppressed(deps.db, workspaceId, email));
  const addSuppression =
    deps.addSuppression ??
    (async (workspaceId, email, reason) => {
      await addEmailSuppression(deps.db, { workspaceId, email, reason, createdBy: null });
    });
  let smtpWarned = false;
  let noBaseUrlWarned = false;

  return async (window, notice, event) => {
    if (!deps.mailer) {
      if (!smtpWarned) {
        log.warn("SMTP_HOST not set — status page subscriber notifications disabled");
        smtpWarned = true;
      }
      return;
    }
    if (!deps.publicUrlBase) {
      if (!noBaseUrlWarned) {
        log.warn("STATUSPAGE_PUBLIC_URL not set — subscriber incident e-mails have no links, sending skipped");
        noBaseUrlWarned = true;
      }
      return;
    }
    const targets = await lookup(window);
    await Promise.all(
      targets.map(async (target) => {
        if (target.workspaceId && (await isSuppressed(target.workspaceId, target.email))) {
          log.debug?.(
            { email: target.email, statusPageId: target.statusPageId },
            "subscriber maintenance e-mail skipped (suppressed)",
          );
          return;
        }
        const unsubscribeUrl = subscriptionUrl(deps.publicUrlBase!, target.token, "unsubscribe");
        const pageUrl = publicPageUrl(deps.publicUrlBase!, target.slug);
        const message = subscriberMaintenanceEmailMessage({
          pageName: target.pageName,
          pageUrl,
          windowName: notice.name,
          event,
          startsAt: notice.occurrenceStartsAt.toISOString(),
          endsAt: notice.occurrenceEndsAt.toISOString(),
          unsubscribeUrl,
        });
        const result = await sendEmail(deps.mailer!, target.email, message);
        if (!result.ok) {
          log.warn(
            { to: target.email, slug: target.slug, windowId: window.id, event, error: result.error },
            "subscriber maintenance e-mail could not be sent",
          );
          if (result.hardBounce && target.workspaceId) {
            try {
              await addSuppression(target.workspaceId, normalizeEmailAddress(target.email), "hard_bounce");
            } catch (err) {
              log.warn(
                { to: target.email, err: err instanceof Error ? err.message : String(err) },
                "subscriber hard-bounce auto-suppression failed",
              );
            }
          }
        }
      }),
    );
  };
}
