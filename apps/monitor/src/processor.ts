import type pino from "pino";
import {
  AUTO_RESOLVE_PERFORMANCE_SUPERSEDED_MESSAGE,
  AUTO_RESOLVE_PERFORMANCE_UPDATE_MESSAGE,
  AUTO_RESOLVE_UPDATE_MESSAGE,
  applyRegionalCheck,
  firstReminderAt,
  insertUserEventsForWorkspace,
  isSnoozeActive,
  listMonitorNotificationChannels,
  openIncident,
  recordCheck,
  resolveOpenIncidents,
  setMonitorCheckState,
  setMonitorDomainExpiry,
  setMonitorSslExpiry,
  shouldEscalateReminder,
  type ChannelConfig,
  type CheckOutcome,
  type Db,
  type DueReminder,
  type Monitor,
} from "@staysgreen/db";
import { decideWithThreshold, isSlowCheck, type ThresholdDecision } from "./incident";
import { type EmailSendOptions, type EmailSender } from "./notify-email";
import { notifySlack } from "./notify-slack";
import { notifyDiscord } from "./notify-discord";
import { notifyNtfy } from "./notify-ntfy";
import { notifyGotify } from "./notify-gotify";
import { notifyTeams } from "./notify-teams";
import { notifyPagerDuty } from "./notify-pagerduty";
import { type TelegramSender } from "./notify-telegram";
import {
  buildIncidentDeliveryPayload,
  notifyWebhookChannel,
  type DeliveryAttemptReport,
  type DeliveryRecorder,
  type IncidentEvent,
  type MonitorInfo,
  type NotificationDeliveryEvent,
  type NotificationDeliveryPayload,
  type NotifyOutcome,
  type ReminderInfo,
} from "./notify";
import { runCheck } from "./check";

export interface ProcessDeps {
  db: Db;
  /**
   * Regional probe identity (`PROBE_REGION`). When set, the check is recorded
   * with this region and per-region thresholds + multi-region consensus are
   * applied atomically via applyRegionalCheck (returned directives flow
   * through the same incident/notification pipeline below). Omitted/null
   * preserves the legacy single-probe path.
   */
  region?: string | null;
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
  /**
   * Resolves the monitor's optional escalation channel (workspace-scoped,
   * getNotificationChannelConfig). Used on the first reminder only.
   */
  escalationChannelLookup?: (monitor: Monitor, channelId: string) => Promise<ChannelConfig | null>;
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
  /** Workspace suppression lookup; suppressed addresses are skipped before sending. */
  isEmailSuppressed?: (workspaceId: string, email: string) => Promise<boolean>;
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
  /**
   * Delivery-log recorder (injected by the scheduler; fakeable in tests).
   * Every channel/legacy send is recorded through this abstraction; failures
   * and timeouts are swallowed so notifications are never affected.
   */
  deliveryRecorder?: DeliveryRecorder | null;
  /** Injectable clock for snooze suppression + reminder scheduling (tests). */
  now?: () => Date;
  logger?: pino.Logger;
}

/** Captures the detailed result of one sender call when recording is enabled. */
function captureDeliveryReport(
  enabled: boolean,
  workspaceId?: string,
): {
  options: EmailSendOptions;
  getReport: () => DeliveryAttemptReport | null;
} {
  let report: DeliveryAttemptReport | null = null;
  return {
    options: enabled
      ? {
          onResult: (next: DeliveryAttemptReport) => {
            report = next;
          },
          ...(workspaceId ? { workspaceId } : {}),
        }
      : {},
    getReport: () => report,
  };
}

/** Maps notification events to the delivery-log event enum. */
function deliveryEventType(
  event: IncidentEvent,
): "incident_opened" | "incident_resolved" | "incident_reminder" {
  if (event === "reminder") return "incident_reminder";
  return event === "opened" ? "incident_opened" : "incident_resolved";
}

interface RecordDeliveryArgs {
  deps: ProcessDeps;
  workspaceId: string;
  channelId: string | null;
  channelName: string;
  channelType:
    | "slack"
    | "telegram"
    | "email"
    | "webhook"
    | "discord"
    | "ntfy"
    | "gotify"
    | "teams"
    | "pagerduty";
  monitorId: string;
  incidentId: string | null;
  eventType: NotificationDeliveryEvent;
  payload: NotificationDeliveryPayload;
  sent: boolean;
  report: DeliveryAttemptReport | null;
  startedAt: number;
  fallbackError?: string;
  fallbackAttempts?: number;
}

/**
 * Records one delivery attempt through the injected recorder. Never throws:
 * recording failures/timeouts are logged and swallowed separately from the
 * notification result.
 */
async function recordDeliveryAttempt(args: RecordDeliveryArgs): Promise<void> {
  const recorder = args.deps.deliveryRecorder;
  if (!recorder) return;
  const { report } = args;
  try {
    await recorder.record({
      workspaceId: args.workspaceId,
      channelId: args.channelId,
      channelName: args.channelName,
      channelType: args.channelType,
      monitorId: args.monitorId,
      incidentId: args.incidentId,
      eventType: args.eventType,
      status: args.sent ? "success" : "failed",
      httpStatus: report?.httpStatus ?? null,
      errorMessage: args.sent
        ? null
        : (report?.error ?? args.fallbackError ?? "delivery_failed"),
      attemptCount: report?.attempts ?? args.fallbackAttempts ?? 1,
      durationMs: report?.durationMs ?? Math.max(0, Date.now() - args.startedAt),
      payload: args.payload,
      retriedFromId: null,
    });
  } catch (err) {
    args.deps.logger?.warn(
      {
        monitorId: args.monitorId,
        channelId: args.channelId,
        eventType: args.eventType,
        err: err instanceof Error ? err.message : String(err),
      },
      "notification delivery recording failed",
    );
  }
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
  const now = deps.now?.() ?? new Date();
  const region = deps.region?.trim() || null;
  const outcome = await execute(monitor);
  const slow = isSlowCheck(outcome.ok, outcome.responseTimeMs, monitor.responseTimeThresholdMs);

  await recordCheck(db, monitor.id, { ...outcome, slow }, region ?? undefined);

  if (deps.maintenanceLookup && (await deps.maintenanceLookup(monitor))) {
    // scheduled silence: checks are recorded, but no state transitions happen
    deps.logger?.debug(
      { monitorId: monitor.id, outcomeOk: outcome.ok, ...(region ? { region } : {}) },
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
  // whois checks mirror the last known domain expiry onto the monitor row
  if (monitor.type === "whois" && outcome.domainExpiresAt !== undefined) {
    await setMonitorDomainExpiry(db, monitor.id, outcome.domainExpiresAt);
  }

  let decision: ThresholdDecision;
  if (region) {
    // Regional mode: per-region threshold + degradation state, multi-region
    // consensus and monitor status/counters update happen atomically in one
    // transaction serialized by the monitor row lock. Only the region that
    // observes a transition receives incident directives, so concurrent
    // regions never double-open or double-notify.
    const transition = await applyRegionalCheck(db, {
      monitorId: monitor.id,
      region,
      outcome: { ...outcome, slow },
      now,
    });
    if (!transition) return outcome;
    decision = transition;
    deps.logger?.debug(
      {
        monitorId: monitor.id,
        region,
        status: transition.status,
        regionStatus: transition.regionStatus,
        failedRegions: transition.failedRegions,
        degradedRegions: transition.degradedRegions,
      },
      "regional check applied",
    );
  } else {
    // Legacy single-probe path: unchanged decideWithThreshold semantics.
    decision = decideWithThreshold(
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

    let incidentId: string | null = null;
    if (action === "open") {
      const opened = await openIncident(db, monitor.id, incidentMessage, kind, {
        nextReminderAt: firstReminderAt(now, monitor.alertReminderMinutes, monitor.maxReminders),
      });
      incidentId = opened ?? null;
    } else {
      const resolved = await resolveOpenIncidents(db, monitor.id, {
        kind,
        message:
          kind === "performance"
            ? perfSuperseded
              ? AUTO_RESOLVE_PERFORMANCE_SUPERSEDED_MESSAGE
              : AUTO_RESOLVE_PERFORMANCE_UPDATE_MESSAGE
            : AUTO_RESOLVE_UPDATE_MESSAGE,
      });
      incidentId =
        Array.isArray(resolved) && resolved.length > 0 ? resolved[resolved.length - 1]! : null;
    }

    // A performance incident superseded by an availability outage is resolved
    // quietly; the availability-open directive in the same decision notifies
    // channels with the actual DOWN condition.
    if (perfSuperseded) continue;

    // Snooze suppresses notifications only: the check, monitor status,
    // incident row and public status-page state above already updated.
    const snoozed = isSnoozeActive(monitor.snoozedUntil, now);
    if (snoozed) {
      deps.logger?.debug(
        { monitorId: monitor.id, event, kind },
        "notifications suppressed: monitor is snoozed",
      );
      continue;
    }

    const notifyOutcome =
      kind === "performance"
        ? { responseTimeMs: outcome.responseTimeMs, error: incidentMessage, kind: "performance" as const }
        : { responseTimeMs: outcome.responseTimeMs, error: action === "open" ? (outcome.error ?? null) : null };
    const eventType = deliveryEventType(event);
    const payload = buildIncidentDeliveryPayload({
      event: eventType,
      monitor: info,
      outcome: notifyOutcome,
      link,
    });
    const recording = Boolean(deps.deliveryRecorder);

    // Each channel is independent (timeout + single retry internally) and
    // runs concurrently; a failure never breaks the check loop.
    const slackCapture = captureDeliveryReport(recording);
    const slackStartedAt = Date.now();
    const telegramCapture = captureDeliveryReport(recording);
    const telegramStartedAt = Date.now();
    const channels = await Promise.all([
      monitor.slackWebhookUrl
        ? slack(monitor.slackWebhookUrl, info, event, notifyOutcome, slackCapture.options, link).then(
            async (sent) => {
              await recordDeliveryAttempt({
                deps,
                workspaceId: monitor.workspaceId,
                channelId: null,
                channelName: "Legacy Slack",
                channelType: "slack",
                monitorId: monitor.id,
                incidentId,
                eventType,
                payload,
                sent,
                report: slackCapture.getReport(),
                startedAt: slackStartedAt,
              });
              return sent;
            },
          )
        : Promise.resolve(true),
      monitor.telegramChatId && telegram
        ? (recording
            ? telegram(
                monitor.telegramChatId,
                info,
                event,
                notifyOutcome,
                link,
                telegramCapture.options,
              )
            : telegram(monitor.telegramChatId, info, event, notifyOutcome, link)
          ).then(async (sent) => {
            await recordDeliveryAttempt({
              deps,
              workspaceId: monitor.workspaceId,
              channelId: null,
              channelName: "Legacy Telegram",
              channelType: "telegram",
              monitorId: monitor.id,
              incidentId,
              eventType,
              payload,
              sent,
              report: telegramCapture.getReport(),
              startedAt: telegramStartedAt,
            });
            return sent;
          })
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
      const suppressed = deps.isEmailSuppressed
        ? await deps.isEmailSuppressed(monitor.workspaceId, monitor.notifyEmail)
        : false;
      if (suppressed) {
        deps.logger?.debug?.(
          { monitorId: monitor.id, to: monitor.notifyEmail },
          "notification e-mail skipped (suppressed)",
        );
      } else {
        const emailCapture = captureDeliveryReport(recording, monitor.workspaceId);
        const emailStartedAt = Date.now();
        let sent: boolean;
        if (kind === "performance") {
          sent = recording
            ? await email(monitor.notifyEmail, info, event, incidentMessage, kind, emailCapture.options)
            : await email(monitor.notifyEmail, info, event, incidentMessage, kind);
        } else if (recording) {
          sent = await email(
            monitor.notifyEmail,
            info,
            event,
            outcome.error ?? null,
            undefined,
            emailCapture.options,
          );
        } else {
          sent = await email(monitor.notifyEmail, info, event, outcome.error ?? null);
        }
        await recordDeliveryAttempt({
          deps,
          workspaceId: monitor.workspaceId,
          channelId: null,
          channelName: "Legacy e-mail",
          channelType: "email",
          monitorId: monitor.id,
          incidentId,
          eventType,
          payload,
          sent,
          report: emailCapture.getReport(),
          startedAt: emailStartedAt,
        });
        if (!sent) {
          deps.logger?.warn({ monitorId: monitor.id, to: monitor.notifyEmail }, "notification e-mail could not be sent");
        }
      }
    }

    // Relational notification channels (new path): resolve the monitor's
    // channels in ONE joined query and dispatch them with the same senders.
    // The legacy flat fields above keep working in the same send path during
    // the transition, so upgrading self-hosters never lose notifications.
    if (deps.channelLookup) {
      const linked = await deps.channelLookup(monitor);
      await Promise.all(
        linked.map((channel) =>
          dispatchChannel(deps, channel, info, event, notifyOutcome, link, incidentId),
        ),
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
  if (notifyOn === "down_only") return event === "opened" || event === "reminder";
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
  incidentId: string | null = null,
  reminder?: ReminderInfo | null,
): Promise<boolean> {
  const logger = deps.logger;
  // Per-channel notify_on filter (default 'all' keeps previous behavior).
  if (!shouldNotifyFor(channel.notifyOn, event)) return false;
  const eventType = deliveryEventType(event);
  const payload = buildIncidentDeliveryPayload({
    event: eventType,
    monitor: info,
    outcome,
    link,
    reminder,
  });
  const recording = Boolean(deps.deliveryRecorder);
  const workspaceId = channel.workspaceId ?? "";
  const record = async (
    sent: boolean,
    startedAt: number,
    report: DeliveryAttemptReport | null,
    fallbackError?: string,
    fallbackAttempts?: number,
  ) =>
    recordDeliveryAttempt({
      deps,
      workspaceId,
      channelId: channel.id,
      channelName: channel.name,
      channelType: channel.type,
      monitorId: info.id,
      incidentId,
      eventType,
      payload,
      sent,
      report,
      startedAt,
      fallbackError,
      fallbackAttempts,
    });

  if (channel.type === "slack") {
    if (!channel.slackWebhookUrl) {
      await record(false, Date.now(), null, "missing_config", 0);
      return false;
    }
    const sender = deps.slackNotifier ?? notifySlack;
    const capture = captureDeliveryReport(recording);
    const startedAt = Date.now();
    const sent = reminder
      ? await sender(channel.slackWebhookUrl, info, event, outcome, capture.options, link, reminder)
      : await sender(channel.slackWebhookUrl, info, event, outcome, capture.options, link);
    await record(sent, startedAt, capture.getReport());
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "slack channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "telegram") {
    if (!channel.telegramChatId || !deps.telegramNotifier) {
      await record(false, Date.now(), null, "telegram_not_configured", 0);
      logger?.warn(
        { monitorId: info.id, channelId: channel.id, tokenConfigured: Boolean(deps.telegramNotifier) },
        "telegram channel notification skipped (bot token not configured)",
      );
      return false;
    }
    const capture = captureDeliveryReport(recording);
    const startedAt = Date.now();
    let sent: boolean;
    if (recording) {
      sent = reminder
        ? await deps.telegramNotifier(
            channel.telegramChatId, info, event, outcome, link, capture.options, reminder,
          )
        : await deps.telegramNotifier(
            channel.telegramChatId, info, event, outcome, link, capture.options,
          );
    } else if (reminder) {
      sent = await deps.telegramNotifier(
        channel.telegramChatId, info, event, outcome, link, undefined, reminder,
      );
    } else {
      sent = await deps.telegramNotifier(channel.telegramChatId, info, event, outcome, link);
    }
    await record(sent, startedAt, capture.getReport());
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "telegram channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "webhook") {
    // Generic JSON endpoint; generic incident payload shape, optionally
    // HMAC-signed with the channel secret.
    if (!channel.webhookUrl) {
      await record(false, Date.now(), null, "missing_config", 0);
      return false;
    }
    const capture = captureDeliveryReport(recording);
    const startedAt = Date.now();
    const webhookOptions: Record<string, unknown> = { secret: channel.webhookSecret };
    if (recording) Object.assign(webhookOptions, capture.options);
    if (reminder) webhookOptions.reminder = reminder;
    const sent = await (deps.webhookChannelNotifier ?? notifyWebhookChannel)(
      channel.webhookUrl,
      info,
      event,
      outcome,
      webhookOptions,
    );
    await record(sent, startedAt, capture.getReport());
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "webhook channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "discord") {
    if (!channel.discordWebhookUrl) {
      await record(false, Date.now(), null, "missing_config", 0);
      return false;
    }
    const capture = captureDeliveryReport(recording);
    const startedAt = Date.now();
    const sent = reminder
      ? await (deps.discordNotifier ?? notifyDiscord)(
          channel.discordWebhookUrl, info, event, outcome, capture.options, link, reminder,
        )
      : await (deps.discordNotifier ?? notifyDiscord)(
          channel.discordWebhookUrl, info, event, outcome, capture.options, link,
        );
    await record(sent, startedAt, capture.getReport());
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "discord channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "ntfy") {
    if (!channel.ntfyServerUrl || !channel.ntfyTopic) {
      await record(false, Date.now(), null, "missing_config", 0);
      return false;
    }
    const capture = captureDeliveryReport(recording);
    const startedAt = Date.now();
    const ntfyConfig = {
      serverUrl: channel.ntfyServerUrl,
      topic: channel.ntfyTopic,
      token: channel.ntfyToken,
      priority: channel.ntfyPriority,
      tags: channel.ntfyTags,
    };
    const sent = reminder
      ? await (deps.ntfyNotifier ?? notifyNtfy)(ntfyConfig, info, event, outcome, capture.options, link, reminder)
      : await (deps.ntfyNotifier ?? notifyNtfy)(ntfyConfig, info, event, outcome, capture.options, link);
    await record(sent, startedAt, capture.getReport());
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "ntfy channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "gotify") {
    if (!channel.gotifyServerUrl || !channel.gotifyAppToken) {
      await record(false, Date.now(), null, "missing_config", 0);
      return false;
    }
    const capture = captureDeliveryReport(recording);
    const startedAt = Date.now();
    const gotifyConfig = {
      serverUrl: channel.gotifyServerUrl,
      appToken: channel.gotifyAppToken,
      priority: channel.gotifyPriority,
    };
    const sent = reminder
      ? await (deps.gotifyNotifier ?? notifyGotify)(gotifyConfig, info, event, outcome, capture.options, link, reminder)
      : await (deps.gotifyNotifier ?? notifyGotify)(gotifyConfig, info, event, outcome, capture.options, link);
    await record(sent, startedAt, capture.getReport());
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "gotify channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "teams") {
    if (!channel.teamsWebhookUrl) {
      await record(false, Date.now(), null, "missing_config", 0);
      return false;
    }
    const capture = captureDeliveryReport(recording);
    const startedAt = Date.now();
    const sent = reminder
      ? await (deps.teamsNotifier ?? notifyTeams)(
          channel.teamsWebhookUrl, info, event, outcome, capture.options, link, reminder,
        )
      : await (deps.teamsNotifier ?? notifyTeams)(
          channel.teamsWebhookUrl, info, event, outcome, capture.options, link,
        );
    await record(sent, startedAt, capture.getReport());
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "teams channel notification could not be delivered");
    return sent;
  }
  if (channel.type === "pagerduty") {
    if (!channel.pagerdutyRoutingKey) {
      await record(false, Date.now(), null, "missing_config", 0);
      return false;
    }
    const capture = captureDeliveryReport(recording);
    const startedAt = Date.now();
    const pagerdutyConfig = { routingKey: channel.pagerdutyRoutingKey };
    const sent = reminder
      ? await (deps.pagerdutyNotifier ?? notifyPagerDuty)(
          pagerdutyConfig, info, event, outcome, capture.options, link, reminder,
        )
      : await (deps.pagerdutyNotifier ?? notifyPagerDuty)(
          pagerdutyConfig, info, event, outcome, capture.options, link,
        );
    await record(sent, startedAt, capture.getReport());
    if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "pagerduty channel notification could not be delivered");
    return sent;
  }
  // email
  if (!channel.emailTo || !deps.emailNotifier) {
    await record(
      false,
      Date.now(),
      null,
      deps.emailNotifier ? "missing_config" : "smtp_not_configured",
      0,
    );
    logger?.warn(
      { monitorId: info.id, channelId: channel.id, smtpConfigured: Boolean(deps.emailNotifier) },
      "email channel notification skipped (SMTP not configured)",
    );
    return false;
  }
  if (deps.isEmailSuppressed) {
    const suppressed = await deps.isEmailSuppressed(workspaceId, channel.emailTo);
    if (suppressed) {
      logger?.debug?.(
        { monitorId: info.id, channelId: channel.id },
        "email channel notification skipped (suppressed)",
      );
      return false;
    }
  }
  const capture = captureDeliveryReport(recording, workspaceId);
  const startedAt = Date.now();
  let sent: boolean;
  if (reminder) {
    sent = await deps.emailNotifier(
      channel.emailTo,
      info,
      event,
      outcome.error,
      outcome.kind,
      capture.options,
      reminder,
    );
  } else if (outcome.kind === "performance") {
    sent = recording
      ? await deps.emailNotifier(channel.emailTo, info, event, outcome.error, outcome.kind, capture.options)
      : await deps.emailNotifier(channel.emailTo, info, event, outcome.error, outcome.kind);
  } else if (recording) {
    sent = await deps.emailNotifier(
      channel.emailTo,
      info,
      event,
      outcome.error,
      undefined,
      capture.options,
    );
  } else {
    sent = await deps.emailNotifier(channel.emailTo, info, event, outcome.error);
  }
  await record(sent, startedAt, capture.getReport());
  if (!sent) logger?.warn({ monitorId: info.id, channelId: channel.id }, "email channel notification could not be delivered");
  return sent;
}


export interface ReminderProcessingResult {
  suppressed: boolean;
  reminderNumber: number;
  escalated: boolean;
}

/**
 * Processes one atomically-claimed reminder (claimDueReminders): re-notifies
 * the monitor's destinations with event "reminder" and reminder metadata, and
 * notifies the monitor's escalation channel WITH the first reminder
 * (reminderNumber === 1). Never throws on delivery failures; the scheduler
 * catches unexpected errors (e.g. DB lookup failures).
 */
export async function processReminder(
  deps: ProcessDeps,
  due: DueReminder,
): Promise<ReminderProcessingResult> {
  const { db } = deps;
  const { monitor } = due;
  const now = deps.now?.() ?? new Date();
  if (isSnoozeActive(monitor.snoozedUntil, now)) {
    // The SQL claim already excludes snoozed monitors; this guards the tiny
    // race where a snooze is applied between the claim and the send.
    deps.logger?.debug(
      { monitorId: monitor.id, incidentId: due.incidentId },
      "alert reminder suppressed: monitor is snoozed",
    );
    return { suppressed: true, reminderNumber: due.reminderNumber, escalated: false };
  }

  const email = deps.emailNotifier ?? null;
  const slack = deps.slackNotifier ?? notifySlack;
  const telegram = deps.telegramNotifier ?? null;
  const link = deps.dashboardUrl ? `${deps.dashboardUrl}/monitors/${monitor.id}` : undefined;
  const info: MonitorInfo = {
    id: monitor.id,
    name: monitor.name,
    target: monitor.target,
    type: monitor.type,
  };
  const performance = due.incidentKind === "performance";
  const outcome: NotifyOutcome = {
    responseTimeMs: null,
    error: due.incidentMessage,
    ...(performance ? { kind: "performance" as const } : {}),
  };
  const event: IncidentEvent = "reminder";
  const eventType = deliveryEventType(event);
  const recording = Boolean(deps.deliveryRecorder);

  const escalationChannelId =
    shouldEscalateReminder(due.reminderNumber) ? monitor.escalationChannelId : null;
  let escalationChannel: ChannelConfig | null = null;
  if (escalationChannelId && deps.escalationChannelLookup) {
    try {
      escalationChannel = await deps.escalationChannelLookup(monitor, escalationChannelId);
      if (!escalationChannel) {
        deps.logger?.warn(
          { monitorId: monitor.id, channelId: escalationChannelId },
          "escalation channel not found; skipping escalation",
        );
      }
    } catch (err) {
      deps.logger?.warn(
        {
          monitorId: monitor.id,
          channelId: escalationChannelId,
          err: err instanceof Error ? err.message : String(err),
        },
        "escalation channel lookup failed",
      );
    }
  }
  const reminder: ReminderInfo = {
    number: due.reminderNumber,
    max: monitor.maxReminders,
    intervalMinutes: monitor.alertReminderMinutes ?? 0,
    escalated: Boolean(escalationChannel),
  };
  const payload = buildIncidentDeliveryPayload({
    event: eventType,
    monitor: info,
    outcome,
    link,
    reminder,
  });

  // Legacy flat fields keep working for reminders too, with delivery logging.
  const slackCapture = captureDeliveryReport(recording);
  const slackStartedAt = Date.now();
  const telegramCapture = captureDeliveryReport(recording);
  const telegramStartedAt = Date.now();
  const [slackSent, telegramSent] = await Promise.all([
    monitor.slackWebhookUrl
      ? slack(
          monitor.slackWebhookUrl, info, event, outcome, slackCapture.options, link, reminder,
        ).then(async (sent) => {
          await recordDeliveryAttempt({
            deps,
            workspaceId: monitor.workspaceId,
            channelId: null,
            channelName: "Legacy Slack",
            channelType: "slack",
            monitorId: monitor.id,
            incidentId: due.incidentId,
            eventType,
            payload,
            sent,
            report: slackCapture.getReport(),
            startedAt: slackStartedAt,
          });
          return sent;
        })
      : Promise.resolve(true),
    monitor.telegramChatId && telegram
      ? (recording
          ? telegram(
              monitor.telegramChatId, info, event, outcome, link, telegramCapture.options, reminder,
            )
          : telegram(
              monitor.telegramChatId, info, event, outcome, link, undefined, reminder,
            )
        ).then(async (sent) => {
          await recordDeliveryAttempt({
            deps,
            workspaceId: monitor.workspaceId,
            channelId: null,
            channelName: "Legacy Telegram",
            channelType: "telegram",
            monitorId: monitor.id,
            incidentId: due.incidentId,
            eventType,
            payload,
            sent,
            report: telegramCapture.getReport(),
            startedAt: telegramStartedAt,
          });
          return sent;
        })
      : Promise.resolve(true),
  ]);
  if (monitor.slackWebhookUrl && !slackSent) {
    deps.logger?.warn({ monitorId: monitor.id }, "slack reminder could not be delivered");
  }
  if (monitor.telegramChatId && !telegramSent) {
    deps.logger?.warn(
      { monitorId: monitor.id, tokenConfigured: Boolean(deps.telegramNotifier) },
      "telegram reminder could not be delivered",
    );
  }
  if (monitor.notifyEmail && email) {
    const suppressed = deps.isEmailSuppressed
      ? await deps.isEmailSuppressed(monitor.workspaceId, monitor.notifyEmail)
      : false;
    if (suppressed) {
      deps.logger?.debug?.(
        { monitorId: monitor.id, to: monitor.notifyEmail },
        "reminder e-mail skipped (suppressed)",
      );
    } else {
      const emailCapture = captureDeliveryReport(recording, monitor.workspaceId);
      const emailStartedAt = Date.now();
      const sent = await email(
        monitor.notifyEmail,
        info,
        event,
        due.incidentMessage,
        outcome.kind,
        emailCapture.options,
        reminder,
      );
      await recordDeliveryAttempt({
        deps,
        workspaceId: monitor.workspaceId,
        channelId: null,
        channelName: "Legacy e-mail",
        channelType: "email",
        monitorId: monitor.id,
        incidentId: due.incidentId,
        eventType,
        payload,
        sent,
        report: emailCapture.getReport(),
        startedAt: emailStartedAt,
      });
      if (!sent) {
        deps.logger?.warn(
          { monitorId: monitor.id, to: monitor.notifyEmail },
          "reminder e-mail could not be sent",
        );
      }
    }
  }

  // Linked relational channels + the escalation channel on reminder #1.
  if (deps.channelLookup || escalationChannel) {
    const linked = deps.channelLookup ? await deps.channelLookup(monitor) : [];
    const channels = [...linked];
    if (escalationChannel) {
      const alreadyNotified = linked.some(
        (channel) =>
          channel.id === escalationChannel!.id && shouldNotifyFor(channel.notifyOn, event),
      );
      if (!alreadyNotified) {
        // Escalation is an explicit routing choice — deliver even if the
        // channel's general notify_on preference is recovery_only.
        channels.push({ ...escalationChannel, notifyOn: "all" });
      }
    }
    await Promise.all(
      channels.map((channel) =>
        dispatchChannel(deps, channel, info, event, outcome, link, due.incidentId, reminder),
      ),
    );
  }

  try {
    await insertUserEventsForWorkspace(db, {
      workspaceId: monitor.workspaceId,
      type: "incident.reminder",
      title: `Reminder: ${monitor.name} is still ${performance ? "degraded" : "down"}`,
      body: `Reminder ${due.reminderNumber} of ${monitor.maxReminders}${
        reminder.escalated ? " · escalated" : ""
      }${due.incidentMessage ? ` · ${due.incidentMessage}` : ""}`,
      link: `/monitors/${monitor.id}`,
    });
  } catch (err) {
    deps.logger?.warn({ err, monitorId: monitor.id }, "in-app reminder fan-out failed");
  }

  return {
    suppressed: false,
    reminderNumber: due.reminderNumber,
    escalated: Boolean(escalationChannel),
  };
}
