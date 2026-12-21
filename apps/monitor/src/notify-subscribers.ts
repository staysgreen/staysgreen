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
  listConfirmedSubscribersForMonitor,
  normalizeEmailAddress,
  type Db,
  type SubscriberTarget,
} from "@staysgreen/db";
import { publicPageUrl, sendEmail, subscriberIncidentEmailMessage, subscriptionUrl } from "@staysgreen/mailer";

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
