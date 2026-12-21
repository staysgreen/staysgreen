import type pino from "pino";
import {
  AUTO_RESOLVE_PERFORMANCE_SUPERSEDED_MESSAGE,
  AUTO_RESOLVE_PERFORMANCE_UPDATE_MESSAGE,
  AUTO_RESOLVE_UPDATE_MESSAGE,
  insertUserEventsForWorkspace,
  listMonitorNotificationChannels,
  openIncident,
  recordCheck,
  resolveOpenIncidents,
  setMonitorCheckState,
  setMonitorSslExpiry,
  type ChannelConfig,
  type CheckOutcome,
  type Db,
  type Monitor,
} from "@staysgreen/db";
import { decideWithThreshold, isSlowCheck } from "./incident";
import { type EmailSender } from "./notify-email";
import { notifySlack } from "./notify-slack";
import { notifyDiscord } from "./notify-discord";
import { notifyNtfy } from "./notify-ntfy";
import { notifyGotify } from "./notify-gotify";
import { notifyTeams } from "./notify-teams";
import { notifyPagerDuty } from "./notify-pagerduty";
import { type TelegramSender } from "./notify-telegram";
import { notifyWebhookChannel, type IncidentEvent, type MonitorInfo, type NotifyOutcome } from "./notify";
import { runCheck } from "./check";

export interface ProcessDeps {
  db: Db;
  /**
   * Answers "is this monitor inside an active maintenance window right now?"
   * (one indexed query per check via isMonitorInMaintenance). Omitted in tests
   * that don't exercise scheduled silence.
   */
  maintenanceLookup?: (monitor: Monitor) => Promise<boolean>;
  emailNotifier?: EmailSender | null;
  /** Slack notifications; monitors with slackWebhookUrl get them. */
  slackNotifier?: typeof notifySlack | null;
  /** Telegram notifications (token bound via createTelegramSender); null = off. */
  telegramNotifier?: TelegramSender | null;
  /**
   * Resolves the monitor's relational notification channels (single joined
   * query, listMonitorNotificationChannels). When present, incident
   * open/close is ALSO dispatched to every linked channel — the legacy flat
   * fields keep working in the same send path during the transition.
   */
  channelLookup?: (monitor: Monitor) => Promise<ChannelConfig[]>;
  /** Discord channel notifications; injectable for tests. */
  discordNotifier?: typeof notifyDiscord | null;
  /** Generic-webhook channel notifications (HMAC signing included); injectable for tests. */
  webhookChannelNotifier?: typeof notifyWebhookChannel;
  /** ntfy channel notifications; injectable for tests. */
  ntfyNotifier?: typeof notifyNtfy;
  /** Gotify channel notifications; injectable for tests. */
  gotifyNotifier?: typeof notifyGotify;
  /** Microsoft Teams channel notifications; injectable for tests. */
  teamsNotifier?: typeof notifyTeams;
  /** PagerDuty Events API v2 notifications; injectable for tests. */
  pagerdutyNotifier?: typeof notifyPagerDuty;
  /** Optional base dashboard URL, added as a link in Slack/Telegram messages. */
  dashboardUrl?: string | null;
  /**
   * Fan-out to confirmed public status-page subscribers on incident
   * open/close (see notify-subscribers). Invoked only on the incident
   * transition itself — retries of the same check in an already-open state
   * never re-send. Failures are warned, never thrown.
   */
  subscriberNotifier?: ((
    monitor: Monitor,
    event: "opened" | "resolved",
    outcomeError: string | null,
    kind?: "availability" | "performance",
  ) => Promise<void>) | null;
  logger?: pino.Logger;
}

/**
 * Runs one check for a monitor and persists the outcome:
 * check row → monitor status + consecutive-failure count → incident
 * open/close → notifications (legacy flat fields + linked channels).
 * All state transitions live in the pure incident module (unit-tested).
 *
 * Status and the consecutive-failure counter are persisted in a single UPDATE
 * (setMonitorCheckState) so the counter survives worker restarts;
 * `consecutiveFailures`/`failureThreshold` are read from the claimed monitor
 * row, keeping multi-worker setups consistent via the existing
 * FOR UPDATE SKIP LOCKED claim.
 *
 * During an active maintenance window the check still runs and is recorded,
 * but everything else is frozen: no monitor status change, no incident
 * open/close, no notifications. When the window ends, the next failing check
 * opens the incident as usual (the monitor status was left untouched).
 */
export async function processCheck(
  deps: ProcessDeps,
  monitor: Monitor,
  execute: (monitor: Monitor) => Promise<CheckOutcome> = (m) => runCheck(m),
): Promise<CheckOutcome> {
  const { db } = deps;
  const email = deps.emailNotifier ?? null;
  const slack = deps.slackNotifier ?? notifySlack;
  const telegram = deps.telegramNotifier ?? null;
  const outcome = await execute(monitor);
  const slow = isSlowCheck(outcome.ok, outcome.responseTimeMs, monitor.responseTimeThresholdMs);

  await recordCheck(db, monitor.id, { ...outcome, slow });

  if (deps.maintenanceLookup && (await deps.maintenanceLookup(monitor))) {
    // scheduled silence: checks are recorded, but no state transitions happen
    deps.logger?.debug(
      { monitorId: monitor.id, outcomeOk: outcome.ok },
      "check recorded during maintenance window",
    );
    return outcome;
  }

  // ssl checks mirror the last known cert expiry onto the monitor row so the
  // UI can badge "expires in N days" without querying checks. Undefined (e.g.
  // connection refused) leaves the previous value in place.
  if (monitor.type === "ssl" && outcome.sslExpiresAt !== undefined) {
    await setMonitorSslExpiry(db, monitor.id, outcome.sslExpiresAt);
  }

  const decision = decideWithThreshold(
    {
      status: monitor.status,
      consecutiveFailures: monitor.consecutiveFailures,
      consecutiveSlow: monitor.consecutiveSlow ?? 0,
    },
    outcome.ok,
    monitor.failureThreshold,
    outcome.responseTimeMs,
    monitor.responseTimeThresholdMs,
    monitor.responseTimeThresholdConsecutive,
  );
  if (
    decision.status !== monitor.status ||
    decision.consecutiveFailures !== monitor.consecutiveFailures ||
    decision.consecutiveSlow !== (monitor.consecutiveSlow ?? 0)
  ) {
    await setMonitorCheckState(db, monitor.id, {
      status: decision.status,
      consecutiveFailures: decision.consecutiveFailures,
      consecutiveSlow: decision.consecutiveSlow,
    });
  }

  const link = deps.dashboardUrl ? `${deps.dashboardUrl}/monitors/${monitor.id}` : undefined;
  const info = { id: monitor.id, name: monitor.name, target: monitor.target, type: monitor.type };
  const performanceMessage =
    `Response time ${outcome.responseTimeMs ?? "?"} ms exceeded the ` +
    `${monitor.responseTimeThresholdMs ?? "configured"} ms threshold`;

  for (const directive of decision.incidents) {
    const { action, kind } = directive;
    const event = action === "open" ? "opened" : "resolved";
    const perfSuperseded = kind === "performance" && action === "close" && decision.status === "down";
    const incidentMessage =
      kind === "performance" && action === "open"
        ? performanceMessage
        : kind === "availability" && action === "open"
          ? (outcome.error ?? null)
          : null;

    if (action === "open") {
      await openIncident(db, monitor.id, incidentMessage, kind);
    } else {
      await resolveOpenIncidents(db, monitor.id, {
        kind,
        message:
          kind === "performance"
            ? perfSuperseded
              ? AUTO_RESOLVE_PERFORMANCE_SUPERSEDED_MESSAGE
              : AUTO_RESOLVE_PERFORMANCE_UPDATE_MESSAGE
            : AUTO_RESOLVE_UPDATE_MESSAGE,
      });
    }

    // A performance incident superseded by an availability outage is resolved
    // quietly; the availability-open directive in the same decision notifies
    // channels with the actual DOWN condition.
    if (perfSuperseded) continue;

    const notifyOutcome =
      kind === "performance"
        ? { responseTimeMs: outcome.responseTimeMs, error: incidentMessage, kind: "performance" as const }
        : { responseTimeMs: outcome.responseTimeMs, error: action === "open" ? (outcome.error ?? null) : null };

    // Each channel is independent (timeout + single retry internally) and
    // runs concurrently; a failure never breaks the check loop.
    const channels = await Promise.all([
      monitor.slackWebhookUrl
        ? slack(monitor.slackWebhookUrl, info, event, notifyOutcome, {}, link)
        : Promise.resolve(true),
      monitor.telegramChatId && telegram
        ? telegram(monitor.telegramChatId, info, event, notifyOutcome, link)
        : Promise.resolve(true),
    ]);

    const [slackSent, telegramSent] = channels;
    if (monitor.slackWebhookUrl && !slackSent) {
      deps.logger?.warn({ monitorId: monitor.id }, "slack notification could not be delivered");
    }
    if (monitor.telegramChatId && !telegramSent) {
      deps.logger?.warn(
        { monitorId: monitor.id, tokenConfigured: Boolean(deps.telegramNotifier) },
        "telegram notification could not be delivered",
      );
    }

    if (monitor.notifyEmail && email) {
      const sent =
        kind === "performance"
          ? await email(monitor.notifyEmail, info, event, incidentMessage, kind)
          : await email(monitor.notifyEmail, info, event, outcome.error ?? null);
      if (!sent) {
        deps.logger?.warn({ monitorId: monitor.id, to: monitor.notifyEmail }, "notification e-mail could not be sent");
      }
    }

    // Relational notification channels (new path): resolve the monitor's
    // channels in ONE joined query and dispatch them with the same senders.
    // The legacy flat fields above keep working in the same send path during
    // the transition, so upgrading self-hosters never lose notifications.
    if (deps.channelLookup) {
      const linked = await deps.channelLookup(monitor);
      await Promise.all(
        linked.map((channel) => dispatchChannel(deps, channel, info, event, notifyOutcome, link)),
      );
    }

    // Public status-page subscribers (double opt-in, confirmed only): one
    // notifier call per transition, never re-sent by retries.
    if (deps.subscriberNotifier) {
      try {
        if (kind === "performance") {
          await deps.subscriberNotifier(monitor, event, action === "open" ? incidentMessage : null, kind);
        } else {
          await deps.subscriberNotifier(monitor, event, action === "open" ? (outcome.error ?? null) : null);
        }
      } catch (error) {
        deps.logger?.warn(
          { monitorId: monitor.id, event, error: error instanceof Error ? error.message : String(error) },
          "status page subscriber notification failed",
        );
      }
    }

    // In-app bell fan-out: one row per workspace member (system actor, so
    // nobody is excluded), capped at USER_EVENT_RECIPIENT_CAP by the op.
    // Fire-and-forget by the same contract as the channels above.
    try {
      const title =
        kind === "performance"
          ? action === "open"
            ? `${monitor.name} is degraded`
            : `${monitor.name} is back to normal`
          : action === "open"
            ? `${monitor.name} is down`
            : `${monitor.name} is back up`;
      await insertUserEventsForWorkspace(db, {
        workspaceId: monitor.workspaceId,
        type: action === "open" ? "incident.opened" : "incident.resolved",
        title,
        body: action === "open" ? incidentMessage : null,
        link: `/monitors/${monitor.id}`,
      });
    } catch (err) {
      deps.logger?.warn({ err, monitorId: monitor.id }, "in-app notification fan-out failed");
    }
  }

  return outcome;
}

/**
 * Per-channel notify_on preference: which incident lifecycle events a channel
 * receives. `all` (default) = both; `down_only` = only openings (alerting);
 * `recovery_only` = only resolutions (postmortem/audit). Pure + unit-tested
 * (filter matrix).
 */
export function shouldNotifyFor(
  notifyOn: string | null | undefined,
  event: IncidentEvent,
): boolean {
  if (notifyOn === "down_only") return event === "opened";
  if (notifyOn === "recovery_only") return event === "resolved";
  return true;
}

/**
 * Sends one notification through a relational channel, routing to the same
 * legacy senders by channel type. Missing configuration (Telegram bot token
 * / SMTP) is skipped with a warn, mirroring the legacy flat-field behavior.
 * Channels whose notify_on preference excludes the current event are skipped
 * silently (a preference, not a failure). Never throws — delivery failures
 * must not break the check loop.
 */
export async function dispatchChannel(
  deps: ProcessDeps,
  channel: ChannelConfig,
  info: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  link?: string,
): Promise<boolean> {
  const logger = deps.logger;
  // Per-channel notify_on filter (default 'all' keeps previous behavior).
  if (!shouldNotifyFor(channel.notifyOn, event)) return false;
  if (channel.type === "slack") {
    if (!channel.slackWebhookUrl || !deps.slackNotifier) return false;
    const sent = await deps.slackNotifier(channel.slackWebhookUrl, info, event, outcome, {}, link);
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "slack channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "telegram") {
    if (!channel.telegramChatId || !deps.telegramNotifier) {
      logger?.warn(
        { monitorId: info.id, channelId: channel.id, tokenConfigured: Boolean(deps.telegramNotifier) },
        "telegram channel notification skipped (bot token not configured)",
      );
      return false;
    }
    const sent = await deps.telegramNotifier(channel.telegramChatId, info, event, outcome, link);
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "telegram channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "webhook") {
    // Generic JSON endpoint; generic incident payload shape, optionally
    // HMAC-signed with the channel secret.
    if (!channel.webhookUrl) return false;
    const sent = await (deps.webhookChannelNotifier ?? notifyWebhookChannel)(
      channel.webhookUrl,
      info,
      event,
      outcome,
      { secret: channel.webhookSecret },
    );
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "webhook channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "discord") {
    if (!channel.discordWebhookUrl) return false;
    const sent = await (deps.discordNotifier ?? notifyDiscord)(
      channel.discordWebhookUrl,
      info,
      event,
      outcome,
      {},
      link,
    );
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "discord channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "ntfy") {
    if (!channel.ntfyServerUrl || !channel.ntfyTopic) return false;
    const sent = await (deps.ntfyNotifier ?? notifyNtfy)(
      {
        serverUrl: channel.ntfyServerUrl,
        topic: channel.ntfyTopic,
        token: channel.ntfyToken,
        priority: channel.ntfyPriority,
        tags: channel.ntfyTags,
      },
      info,
      event,
      outcome,
      {},
      link,
    );
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "ntfy channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "gotify") {
    if (!channel.gotifyServerUrl || !channel.gotifyAppToken) return false;
    const sent = await (deps.gotifyNotifier ?? notifyGotify)(
      {
        serverUrl: channel.gotifyServerUrl,
        appToken: channel.gotifyAppToken,
        priority: channel.gotifyPriority,
      },
      info,
      event,
      outcome,
      {},
      link,
    );
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "gotify channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "teams") {
    if (!channel.teamsWebhookUrl) return false;
    const sent = await (deps.teamsNotifier ?? notifyTeams)(
      channel.teamsWebhookUrl,
      info,
      event,
      outcome,
      {},
      link,
    );
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "teams channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "pagerduty") {
    if (!channel.pagerdutyRoutingKey) return false;
    const sent = await (deps.pagerdutyNotifier ?? notifyPagerDuty)(
      { routingKey: channel.pagerdutyRoutingKey },
      info,
      event,
      outcome,
      {},
      link,
    );
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "pagerduty channel notification could not be delivered");
    return sent;
  }
  // email
  if (!channel.emailTo || !deps.emailNotifier) {
    logger?.warn(
      { monitorId: info.id, channelId: channel.id, smtpConfigured: Boolean(deps.emailNotifier) },
      "email channel notification skipped (SMTP not configured)",
    );
    return false;
  }
  const sent =
    outcome.kind === "performance"
      ? await deps.emailNotifier(channel.emailTo, info, event, outcome.error, outcome.kind)
      : await deps.emailNotifier(channel.emailTo, info, event, outcome.error);
  if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "email channel notification could not be delivered");
  return sent;
}
