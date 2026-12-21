/**
 * Public status-page subscriber notifications (incident open/resolve).
 *
 * On every incident transition, the processor fans out to the CONFIRMED
 * (and not-unsubscribed) subscribers of every status page that contains the
 * monitor — one e-mail per (subscriber, page) with the page link and a
 * per-subscription unsubscribe link.
 *
 * Self-host friendly: with SMTP_HOST unset the mailer is null and nothing
 * is sent (one warn, like the weekly digest); subscriptions themselves are
 * still accepted and confirmed by the API. Without STATUSPAGE_PUBLIC_URL
 * the e-mails would have no clickable links, so sends are skipped for the
 * same reason.
 */
import pino from "pino";
import type { Mailer } from "@staysgreen/mailer";
import { listConfirmedSubscribersForMonitor, type Db, type SubscriberTarget } from "@staysgreen/db";
import { publicPageUrl, subscriberIncidentEmailMessage, subscriptionUrl } from "@staysgreen/mailer";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

export interface SubscriberNotifierDeps {
  db: Db;
  /** null = SMTP not configured → warn once and never send. */
  mailer: Mailer | null;
  /** Public base URL of the statuspage app (STATUSPAGE_PUBLIC_URL); null → no links → sends skipped. */
  publicUrlBase: string | null;
  /** Injectable for tests; defaults to the joined subscribers×pages query. */
  lookup?: (monitorId: string) => Promise<SubscriberTarget[]>;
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
        notifyOne(deps.mailer!, deps.publicUrlBase!, log, target, monitor, event, outcomeError, kind),
      ),
    );
  };
}

async function notifyOne(
  mailer: Mailer,
  publicUrlBase: string,
  log: pino.Logger,
  target: SubscriberTarget,
  monitor: { id: string; name: string },
  event: "opened" | "resolved",
  outcomeError: string | null,
  kind?: "availability" | "performance",
): Promise<void> {
  const unsubscribeUrl = subscriptionUrl(publicUrlBase, target.token, "unsubscribe");
  const pageUrl = publicPageUrl(publicUrlBase, target.slug);
  const message = subscriberIncidentEmailMessage({
    pageName: target.pageName,
    pageUrl,
    monitorName: monitor.name,
    event,
    error: outcomeError,
    unsubscribeUrl,
    kind,
  });
  const ok = await mailer.send(target.email, message.subject, message.text, message.html);
  if (!ok) {
    log.warn(
      { to: target.email, slug: target.slug, monitorId: monitor.id },
      "subscriber incident e-mail could not be sent",
    );
  }
}
