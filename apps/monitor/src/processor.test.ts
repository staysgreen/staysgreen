import { describe, expect, it, vi, beforeEach } from "vitest";
import { dispatchChannel, processCheck, processReminder, shouldNotifyFor } from "./processor";
import type { DueReminder } from "@staysgreen/db";
import { insertUserEventsForWorkspace } from "@staysgreen/db";
import type { Db, Monitor } from "@staysgreen/db";
import type pino from "pino";

vi.mock("@staysgreen/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@staysgreen/db")>();
  return {
    ...actual,
    insertUserEventsForWorkspace: vi.fn().mockResolvedValue(1),
  };
});

beforeEach(() => {
  (insertUserEventsForWorkspace as ReturnType<typeof vi.fn>).mockClear();
  (insertUserEventsForWorkspace as ReturnType<typeof vi.fn>).mockResolvedValue(1);
});

function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    userId: "22222222-2222-2222-2222-222222222222",
    workspaceId: "44444444-4444-4444-4444-444444444444",
    name: "example",
    type: "http",
    target: "http://example.com",
    port: null,
    intervalSeconds: 60,
    timeoutSeconds: 10,
    status: "up",
    failureThreshold: 1,
    consecutiveFailures: 0,
    responseTimeThresholdMs: null,
    responseTimeThresholdConsecutive: 3,
    consecutiveSlow: 0,
    minFailedRegions: 1,
    notifyEmail: null,
    slackWebhookUrl: null,
    telegramChatId: null,
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
    keyword: null,
    invertKeyword: false,
    pushToken: null,
    lastPushedAt: null,
    graceSeconds: null,
    cronExpression: null,
    cronTimezone: null,
    maxRunSeconds: null,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastDurationMs: null,
    dnsRecordType: null,
    dnsExpectedValue: null,
    domainExpiresAt: null,
    grpcService: null,
    grpcTls: false,
    whoisServer: null,
    smtpStartTls: false,
    httpMethod: null,
    httpHeaders: null,
    httpBody: null,
    httpExpectedStatus: null,
    httpAssertions: null,
    snoozedUntil: null,
    snoozedAt: null,
    snoozedBy: null,
    snoozeReason: null,
    alertReminderMinutes: null,
    maxReminders: 3,
    escalationChannelId: null,
    lastCheckedAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function makeDb() {
  const setCalls: unknown[] = [];
  const set = vi.fn((arg: unknown) => {
    setCalls.push(arg);
    return { where: vi.fn().mockResolvedValue(undefined) };
  });
  const update = vi.fn(() => ({ set }));
  const values = vi.fn(() => {
    const result = Promise.resolve(undefined) as Promise<undefined> & {
      returning: ReturnType<typeof vi.fn>;
    };
    result.returning = vi.fn().mockResolvedValue([{ id: "55555555-5555-5555-5555-555555555555" }]);
    return result;
  });
  const insert = vi.fn(() => ({ values }));
  // select() chains used by resolveOpenIncidents: open incidents lookup and
  // latest-timeline-update lookup; fakes resolve empty (no updates → no noise).
  const select = vi.fn(() => ({
    from: () => ({
      where: vi.fn().mockResolvedValue([]),
      orderBy: () => ({ limit: () => Promise.resolve([]) }),
    }),
  }));
  const db = { insert, update, select } as unknown as Db & { setCalls: unknown[] };
  (db as { setCalls: unknown[] }).setCalls = setCalls;
  return { db: db as Db & { setCalls: unknown[] }, insert, update, set, values, setCalls };
}

const ok = { ok: true, responseTimeMs: 42, error: null };
const fail = (error = "HTTP 500") => ({ ok: false, responseTimeMs: null, error });

describe("processCheck — threshold 1 (legacy behavior)", () => {
  it("records the check and stays up on success", async () => {
    const { db, set, insert } = makeDb();
    const outcome = await processCheck({ db }, makeMonitor(), async () => ok);

    expect(outcome.ok).toBe(true);
    expect(insert).toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled(); // status + counter unchanged
  });

  it("opens an incident and flips status on first failure", async () => {
    const { db, set, insert } = makeDb();
    await processCheck({ db }, makeMonitor({ status: "up" }), async () => fail());

    expect(set).toHaveBeenCalledWith({ status: "down", consecutiveFailures: 1, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(2); // check row + incident row
  });

  it("sends an e-mail on incident open when notifyEmail is set", async () => {
    const { db } = makeDb();
    const emailNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, emailNotifier },
      makeMonitor({ status: "up", notifyEmail: "ops@example.com" }),
      async () => fail(),
    );

    expect(emailNotifier).toHaveBeenCalledTimes(1);
    const [to, monitor, event, error] = emailNotifier.mock.calls[0]!;
    expect(to).toBe("ops@example.com");
    expect((monitor as { name: string }).name).toBe("example");
    expect(event).toBe("opened");
    expect(error).toBe("HTTP 500");
  });

  it("sends a recovery e-mail on close", async () => {
    const { db } = makeDb();
    const emailNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, emailNotifier },
      makeMonitor({ status: "down", notifyEmail: "ops@example.com" }),
      async () => ({ ok: true, responseTimeMs: 10, error: null }),
    );

    expect(emailNotifier.mock.calls[0]![2]).toBe("resolved");
  });

  it("skips e-mail without notifyEmail", async () => {
    const { db } = makeDb();
    const emailNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, emailNotifier },
      makeMonitor({ status: "up", notifyEmail: null }),
      async () => fail("boom"),
    );

    expect(emailNotifier).not.toHaveBeenCalled();
  });

  it("sends a slack notification on incident open when slackWebhookUrl is set", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, slackNotifier },
      makeMonitor({ status: "up", slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" }),
      async () => ({ ok: false, responseTimeMs: null, error: "HTTP 500" }),
    );

    expect(slackNotifier).toHaveBeenCalledTimes(1);
    const [url, info, event, outcome] = slackNotifier.mock.calls[0]!;
    expect(url).toBe("https://hooks.slack.com/services/T/B/X");
    expect(info).toMatchObject({ name: "example", type: "http" });
    expect(event).toBe("opened");
    expect(outcome).toEqual({ responseTimeMs: null, error: "HTTP 500" });
  });

  it("sends a slack recovery notification on close", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, slackNotifier },
      makeMonitor({ status: "down", slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" }),
      async () => ({ ok: true, responseTimeMs: 42, error: null }),
    );

    expect(slackNotifier.mock.calls[0]![2]).toBe("resolved");
    expect(slackNotifier.mock.calls[0]![3]).toEqual({ responseTimeMs: 42, error: null });
  });

  it("does not send slack without slackWebhookUrl", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, slackNotifier },
      makeMonitor({ status: "up", slackWebhookUrl: null }),
      async () => ({ ok: false, responseTimeMs: null, error: "boom" }),
    );

    expect(slackNotifier).not.toHaveBeenCalled();
  });

  it("sends a telegram notification when the bot token is configured", async () => {
    const { db } = makeDb();
    const telegramNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, telegramNotifier, dashboardUrl: "https://dash.example" },
      makeMonitor({ status: "up", telegramChatId: "-1001234567890" }),
      async () => ({ ok: false, responseTimeMs: null, error: "timeout" }),
    );

    expect(telegramNotifier).toHaveBeenCalledTimes(1);
    const [chatId, info, event, outcome, link] = telegramNotifier.mock.calls[0]!;
    expect(chatId).toBe("-1001234567890");
    expect(info).toMatchObject({ name: "example" });
    expect(event).toBe("opened");
    expect(outcome).toEqual({ responseTimeMs: null, error: "timeout" });
    expect(link).toBe("https://dash.example/monitors/11111111-1111-1111-1111-111111111111");
  });

  it("skips telegram when the bot token is not configured (feature off)", async () => {
    const { db } = makeDb();
    const telegramNotifier = null;
    const monitor = makeMonitor({ status: "up", telegramChatId: "-1001234567890" });
    await processCheck(
      { db, telegramNotifier },
      monitor,
      async () => ({ ok: false, responseTimeMs: null, error: "boom" }),
    );

    // nothing to assert beyond "does not throw" — the channel is simply skipped
    expect(db.insert).toHaveBeenCalled(); // check + incident still recorded
  });

  it("dispatches slack and telegram concurrently on open", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const telegramNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, slackNotifier, telegramNotifier },
      makeMonitor({
        status: "up",
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
        telegramChatId: "12345",
      }),
      async () => ({ ok: false, responseTimeMs: null, error: "boom" }),
    );

    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(telegramNotifier).toHaveBeenCalledTimes(1);
  });

  it("mirrors ssl expiry onto the monitor row for ssl monitors", async () => {
    const { db } = makeDb();
    const expiresAt = new Date(Date.now() + 30 * 86_400_000);
    await processCheck(
      { db },
      makeMonitor({ type: "ssl" }),
      async () => ({ ok: true, responseTimeMs: 8, error: null, message: "expires soon", sslExpiresAt: expiresAt }),
    );

    expect(db.setCalls).toContainEqual({ sslExpiresAt: expiresAt });
  });

  it("does not mirror ssl expiry for non-ssl monitors", async () => {
    const { db } = makeDb();
    await processCheck(
      { db },
      makeMonitor({ type: "http" }),
      async () => ({ ok: true, responseTimeMs: 8, error: null, sslExpiresAt: new Date() }),
    );

    expect(db.update).not.toHaveBeenCalled(); // status unchanged, no ssl mirror
  });

  it("mirrors whois domain expiry onto the monitor row for whois monitors", async () => {
    const { db } = makeDb();
    const expiresAt = new Date(Date.now() + 30 * 86_400_000);
    await processCheck(
      { db },
      makeMonitor({ type: "whois" }),
      async () => ({
        ok: true,
        responseTimeMs: 12,
        error: null,
        message: "domain expires in 30 day(s)",
        domainExpiresAt: expiresAt,
      }),
    );

    expect(db.setCalls).toContainEqual({ domainExpiresAt: expiresAt });
  });

  it("does not mirror whois expiry for other monitor types", async () => {
    const { db } = makeDb();
    await processCheck(
      { db },
      makeMonitor({ type: "http" }),
      async () => ({ ok: true, responseTimeMs: 8, error: null, domainExpiresAt: new Date() }),
    );
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe("processCheck — consecutive failure threshold", () => {
  function failingMonitor(overrides: Partial<Monitor> = {}): Monitor {
    return makeMonitor({ failureThreshold: 3, ...overrides });
  }

  it("keeps the monitor up below the threshold: no incident, no notification, counter persisted", async () => {
    const { db, set, insert } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const outcome = await processCheck(
      { db, slackNotifier },
      failingMonitor({
        status: "up",
        consecutiveFailures: 0,
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      }),
      async () => fail(),
    );

    expect(outcome.ok).toBe(false);
    expect(set).toHaveBeenCalledWith({ status: "up", consecutiveFailures: 1, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(1); // check row only — no incident row
    expect(slackNotifier).not.toHaveBeenCalled();
  });

  it("goes down exactly on the Nth consecutive failure", async () => {
    const { db, set, insert } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, slackNotifier },
      failingMonitor({
        status: "up",
        consecutiveFailures: 2,
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      }),
      async () => fail("timeout"),
    );

    expect(set).toHaveBeenCalledWith({ status: "down", consecutiveFailures: 3, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(2); // check row + incident row
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(slackNotifier.mock.calls[0]![2]).toBe("opened");
  });

  it("does not open anything when N < threshold failures are followed by a success", async () => {
    const { db, set, insert } = makeDb();
    const emailNotifier = vi.fn().mockResolvedValue(true);

    // fail once (threshold 3)...
    await processCheck(
      { db, emailNotifier },
      failingMonitor({ status: "up", consecutiveFailures: 0, notifyEmail: "ops@example.com" }),
      async () => fail(),
    );
    expect(set).toHaveBeenLastCalledWith({ status: "up", consecutiveFailures: 1, consecutiveSlow: 0 });

    // ...then succeed: counter resets, nothing opened, nothing notified
    await processCheck(
      { db, emailNotifier },
      failingMonitor({ status: "up", consecutiveFailures: 1, notifyEmail: "ops@example.com" }),
      async () => ok,
    );

    expect(set).toHaveBeenLastCalledWith({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(2); // two check rows, zero incident rows
    expect(emailNotifier).not.toHaveBeenCalled();
  });

  it("does not reopen an incident while already down", async () => {
    const { db, set, insert } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, slackNotifier },
      failingMonitor({
        status: "down",
        consecutiveFailures: 3,
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      }),
      async () => fail(),
    );

    expect(set).toHaveBeenCalledWith({ status: "down", consecutiveFailures: 4, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(1); // check row only
    expect(slackNotifier).not.toHaveBeenCalled();
  });

  it("closes the incident and resets the counter on recovery from down", async () => {
    const { db, set, insert } = makeDb();
    await processCheck(
      { db },
      failingMonitor({ status: "down", consecutiveFailures: 5, consecutiveSlow: 0 }),
      async () => ok,
    );

    expect(set).toHaveBeenCalledWith({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(1); // check row only
  });

  it("respects the threshold read from the monitor row after an edit (lowered)", async () => {
    const { db, set, insert } = makeDb();
    // threshold changed 5 → 2 while 1 consecutive failure is stored
    await processCheck(
      { db },
      failingMonitor({ status: "up", consecutiveFailures: 1, failureThreshold: 2 }),
      async () => fail(),
    );

    expect(set).toHaveBeenCalledWith({ status: "down", consecutiveFailures: 2, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(2);
  });
});

describe("processCheck — maintenance window", () => {
  const failing = async () => ({ ok: false, responseTimeMs: null, error: "HTTP 503" });

  it("records the check but keeps status, incidents and notifications frozen", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const emailNotifier = vi.fn().mockResolvedValue(true);
    const logger = { debug: vi.fn() } as never;

    const outcome = await processCheck(
      { db, maintenanceLookup: () => Promise.resolve(true), slackNotifier, emailNotifier, logger },
      makeMonitor({
        status: "up",
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
        notifyEmail: "ops@example.com",
      }),
      failing,
    );

    expect(outcome.ok).toBe(false);
    expect(db.insert).toHaveBeenCalledTimes(1); // check row only — no incident row
    expect(db.update).not.toHaveBeenCalled(); // monitor status untouched
    expect(slackNotifier).not.toHaveBeenCalled();
    expect(emailNotifier).not.toHaveBeenCalled();
  });

  it("does not close an open incident during the window", async () => {
    const { db } = makeDb();
    await processCheck(
      { db, maintenanceLookup: () => Promise.resolve(true) },
      makeMonitor({ status: "down" }),
      async () => ({ ok: true, responseTimeMs: 10, error: null }),
    );

    expect(db.update).not.toHaveBeenCalled(); // status stays down
    expect(db.insert).toHaveBeenCalledTimes(1); // check row only
  });

  it("opens the incident normally once the window is over", async () => {
    const { db } = makeDb();
    // first failing check during the window
    await processCheck(
      { db, maintenanceLookup: () => Promise.resolve(true) },
      makeMonitor({ status: "up" }),
      failing,
    );
    // window has ended: lookup now answers false
    await processCheck(
      { db, maintenanceLookup: () => Promise.resolve(false) },
      makeMonitor({ status: "up" }), // status was never flipped during maintenance
      failing,
    );

    expect(db.insert).toHaveBeenCalledTimes(3); // 2 check rows + 1 incident row
    expect(db.update).toHaveBeenCalledTimes(1); // status → down, after the window
  });

  it("runs without a maintenance lookup (backwards compatible)", async () => {
    const { db } = makeDb();
    await processCheck({ db }, makeMonitor({ status: "up" }), failing);

    expect(db.insert).toHaveBeenCalledTimes(2); // check + incident
  });
});

describe("processCheck — status page subscriber notifier", () => {
  const failing = async () => ({ ok: false, responseTimeMs: null, error: "HTTP 503" });
  const succeeding = async () => ({ ok: true, responseTimeMs: 10, error: null });

  it("fans out to subscribers on incident open (not on mere failure)", async () => {
    const { db } = makeDb();
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);

    await processCheck(
      { db, subscriberNotifier },
      makeMonitor({ status: "down" }), // already down → no transition
      failing,
    );
    expect(subscriberNotifier).not.toHaveBeenCalled();

    await processCheck({ db, subscriberNotifier }, makeMonitor({ status: "up" }), failing);
    expect(subscriberNotifier).toHaveBeenCalledTimes(1);
    expect(subscriberNotifier.mock.calls[0]![1]).toBe("opened");
    expect(subscriberNotifier.mock.calls[0]![2]).toBe("HTTP 503");
  });

  it("fans out to subscribers on recovery", async () => {
    const { db } = makeDb();
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);

    await processCheck({ db, subscriberNotifier }, makeMonitor({ status: "down" }), succeeding);

    expect(subscriberNotifier).toHaveBeenCalledTimes(1);
    expect(subscriberNotifier.mock.calls[0]![1]).toBe("resolved");
  });

  it("is skipped inside a maintenance window (notifications frozen)", async () => {
    const { db } = makeDb();
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);

    await processCheck(
      { db, maintenanceLookup: () => Promise.resolve(true), subscriberNotifier },
      makeMonitor({ status: "up" }),
      failing,
    );

    expect(subscriberNotifier).not.toHaveBeenCalled();
  });

  it("survives a failing notifier (logged, check outcome unaffected)", async () => {
    const { db } = makeDb();
    const subscriberNotifier = vi.fn().mockRejectedValue(new Error("subscriber db down"));
    const logger = { debug: vi.fn(), warn: vi.fn() };

    const outcome = await processCheck({ db, subscriberNotifier, logger: logger as never }, makeMonitor({ status: "up" }), failing);

    expect(outcome.ok).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ monitorId: "11111111-1111-1111-1111-111111111111" }),
      "status page subscriber notification failed",
    );
  });

  it("runs without a subscriber notifier (option is optional)", async () => {
    const { db } = makeDb();
    const outcome = await processCheck({ db }, makeMonitor({ status: "up" }), failing);
    expect(outcome.ok).toBe(false);
  });
});

// ---- relational notification channels ----

function makeChannel(overrides: Partial<import("@staysgreen/db").ChannelConfig> = {}) {
  return {
    id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
    workspaceId: "44444444-4444-4444-4444-444444444444",
    name: "Ops Slack",
    type: "slack" as const,
    slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
    telegramChatId: null,
    emailTo: null,
    webhookUrl: null,
    webhookSecret: null,
    discordWebhookUrl: null,
    ntfyServerUrl: null,
    ntfyTopic: null,
    ntfyToken: null,
    ntfyPriority: null,
    ntfyTags: null,
    gotifyServerUrl: null,
    gotifyAppToken: null,
    gotifyPriority: null,
    teamsWebhookUrl: null,
    pagerdutyRoutingKey: null,
    notifyOn: "all" as const,
    ...overrides,
  };
}

describe("processCheck — relational notification channels", () => {
  it("resolves and dispatches a linked slack channel on incident open", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const channelLookup = vi.fn().mockResolvedValue([makeChannel()]);
    await processCheck(
      { db, slackNotifier, channelLookup },
      makeMonitor({ status: "up" }),
      async () => fail("HTTP 500"),
    );

    expect(channelLookup).toHaveBeenCalledWith(expect.objectContaining({ id: "11111111-1111-1111-1111-111111111111" }));
    const [url, info, event, outcome, options, link] = slackNotifier.mock.calls[0]!;
    expect(url).toBe("https://hooks.slack.com/services/T/B/X");
    expect(info).toMatchObject({ name: "example", type: "http" });
    expect(event).toBe("opened");
    expect(outcome).toEqual({ responseTimeMs: null, error: "HTTP 500" });
    expect(options).toEqual({});
    expect(link).toBeUndefined();
  });

  it("dispatches multiple channels concurrently (slack + telegram + email)", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const telegramNotifier = vi.fn().mockResolvedValue(true);
    const emailNotifier = vi.fn().mockResolvedValue(true);
    const channelLookup = vi
      .fn()
      .mockResolvedValue([
        makeChannel(),
        makeChannel({ id: "dddddddd-dddd-dddd-dddd-dddddddddddd", name: "TG", type: "telegram", slackWebhookUrl: null, telegramChatId: "12345" }),
        makeChannel({ id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", name: "Mail", type: "email", slackWebhookUrl: null, emailTo: "ops@example.com" }),
      ]);
    await processCheck(
      { db, slackNotifier, telegramNotifier, emailNotifier, channelLookup },
      makeMonitor({ status: "up" }),
      async () => fail("HTTP 500"),
    );

    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(telegramNotifier).toHaveBeenCalledWith("12345", expect.objectContaining({ name: "example" }), "opened", { responseTimeMs: null, error: "HTTP 500" }, undefined);
    expect(emailNotifier).toHaveBeenCalledWith(
      "ops@example.com",
      expect.anything(),
      "opened",
      "HTTP 500",
    );
  });

  it("dispatches a resolved event to channels on incident close", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const channelLookup = vi.fn().mockResolvedValue([makeChannel()]);
    await processCheck(
      { db, slackNotifier, channelLookup },
      makeMonitor({ status: "down" }),
      async () => ok,
    );
    expect(slackNotifier.mock.calls[0]![2]).toBe("resolved");
  });

  it("does not resolve channels when no incident transition happens", async () => {
    const { db } = makeDb();
    const channelLookup = vi.fn().mockResolvedValue([makeChannel()]);
    await processCheck(
      { db, channelLookup },
      makeMonitor({ status: "up" }),
      async () => ok,
    );
    await processCheck(
      { db, channelLookup },
      makeMonitor({ status: "up", failureThreshold: 3 }),
      async () => fail(),
    );
    expect(channelLookup).not.toHaveBeenCalled();
  });

  it("skips telegram channels without a configured bot token", async () => {
    const { db } = makeDb();
    const telegramNotifier = null;
    const warn = vi.fn();
    const channelLookup = vi
      .fn()
      .mockResolvedValue([
        makeChannel({ type: "telegram", slackWebhookUrl: null, telegramChatId: "12345" }),
      ]);
    await processCheck(
      { db, telegramNotifier, channelLookup, logger: { warn } as never },
      makeMonitor({ status: "up" }),
      async () => fail(),
    );

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: "cccccccc-cccc-cccc-cccc-cccccccccccc", tokenConfigured: false }),
      "telegram channel notification skipped (bot token not configured)",
    );
  });

  it("skips email channels without SMTP", async () => {
    const { db } = makeDb();
    const emailNotifier = null;
    const warn = vi.fn();
    const channelLookup = vi
      .fn()
      .mockResolvedValue([makeChannel({ type: "email", slackWebhookUrl: null, emailTo: "ops@example.com" })]);
    await processCheck(
      { db, emailNotifier, channelLookup, logger: { warn } as never },
      makeMonitor({ status: "up" }),
      async () => fail(),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ smtpConfigured: false }),
      "email channel notification skipped (SMTP not configured)",
    );
  });

  it("keeps the legacy flat-field path working alongside channels", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const channelLookup = vi.fn().mockResolvedValue([makeChannel({ name: "Second Slack" })]);
    await processCheck(
      { db, slackNotifier, channelLookup },
      makeMonitor({ status: "up", slackWebhookUrl: "https://hooks.slack.com/services/LEGACY/X" }),
      async () => fail(),
    );

    // one dispatch for the legacy flat field, one for the linked channel
    expect(slackNotifier).toHaveBeenCalledTimes(2);
    const urls = slackNotifier.mock.calls.map((call) => call[0]);
    expect(urls).toContain("https://hooks.slack.com/services/LEGACY/X");
    expect(urls).toContain("https://hooks.slack.com/services/T/B/X");
  });

  it("suppresses monitor e-mail alerts for suppressed addresses", async () => {
    const { db } = makeDb();
    const emailNotifier = vi.fn().mockResolvedValue(true);
    const isEmailSuppressed = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, emailNotifier, isEmailSuppressed },
      makeMonitor({ status: "up", notifyEmail: "bounced@example.com" }),
      async () => fail("HTTP 500"),
    );
    expect(isEmailSuppressed).toHaveBeenCalledWith(
      "44444444-4444-4444-4444-444444444444",
      "bounced@example.com",
    );
    expect(emailNotifier).not.toHaveBeenCalled();
  });

  it("suppresses email channel delivery for suppressed addresses", async () => {
    const { db } = makeDb();
    const emailNotifier = vi.fn().mockResolvedValue(true);
    const isEmailSuppressed = vi.fn().mockResolvedValue(true);
    const channelLookup = vi
      .fn()
      .mockResolvedValue([makeChannel({ type: "email", slackWebhookUrl: null, emailTo: "ops@example.com" })]);
    await processCheck(
      { db, emailNotifier, isEmailSuppressed, channelLookup },
      makeMonitor({ status: "up" }),
      async () => fail("HTTP 500"),
    );
    expect(isEmailSuppressed).toHaveBeenCalledWith(
      "44444444-4444-4444-4444-444444444444",
      "ops@example.com",
    );
    expect(emailNotifier).not.toHaveBeenCalled();
  });

  it("runs without a channel lookup (backwards compatible)", async () => {
    const { db } = makeDb();
    const outcome = await processCheck({ db }, makeMonitor({ status: "up" }), async () => fail());
    expect(outcome.ok).toBe(false);
  });
});

describe("shouldNotifyFor — notify_on filter matrix (3 preferences × 3 events)", () => {
  it("all channels receive all events", () => {
    expect(shouldNotifyFor("all", "opened")).toBe(true);
    expect(shouldNotifyFor("all", "resolved")).toBe(true);
    expect(shouldNotifyFor("all", "reminder")).toBe(true);
  });

  it("down_only channels receive openings and reminders", () => {
    expect(shouldNotifyFor("down_only", "opened")).toBe(true);
    expect(shouldNotifyFor("down_only", "reminder")).toBe(true);
    expect(shouldNotifyFor("down_only", "resolved")).toBe(false);
  });

  it("recovery_only channels receive only resolutions", () => {
    expect(shouldNotifyFor("recovery_only", "opened")).toBe(false);
    expect(shouldNotifyFor("recovery_only", "reminder")).toBe(false);
    expect(shouldNotifyFor("recovery_only", "resolved")).toBe(true);
  });
});

describe("processCheck — snooze suppression and automatic expiry", () => {
  const NOW = new Date("2026-06-01T12:00:00Z");
  const failing = async () => ({ ok: false, responseTimeMs: null, error: "HTTP 503" });
  const succeeding = async () => ({ ok: true, responseTimeMs: 10, error: null });

  it("suppresses notifications while snoozed but still records check, status and incident", async () => {
    const { db, set, insert } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const emailNotifier = vi.fn().mockResolvedValue(true);
    const channelLookup = vi.fn().mockResolvedValue([makeChannel()]);
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);

    await processCheck(
      {
        db,
        now: () => NOW,
        slackNotifier,
        emailNotifier,
        channelLookup,
        subscriberNotifier,
      },
      makeMonitor({
        status: "up",
        notifyEmail: "ops@example.com",
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
        snoozedUntil: new Date("2026-06-01T13:00:00Z"),
      }),
      failing,
    );

    expect(set).toHaveBeenCalledWith({ status: "down", consecutiveFailures: 1, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(2); // check row + incident row
    expect(slackNotifier).not.toHaveBeenCalled();
    expect(emailNotifier).not.toHaveBeenCalled();
    expect(channelLookup).not.toHaveBeenCalled();
    expect(subscriberNotifier).not.toHaveBeenCalled();
    expect(insertUserEventsForWorkspace).not.toHaveBeenCalled();
  });

  it("suppresses recovery notifications while snoozed but resolves the incident", async () => {
    const { db, set, insert } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);

    await processCheck(
      { db, now: () => NOW, slackNotifier },
      makeMonitor({
        status: "down",
        snoozedUntil: new Date("2026-06-01T13:00:00Z"),
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      }),
      succeeding,
    );

    expect(set).toHaveBeenCalledWith({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(1); // check row; resolve uses update
    expect(slackNotifier).not.toHaveBeenCalled();
  });

  it("resumes notifications automatically once snoozedUntil has passed", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);

    await processCheck(
      { db, now: () => NOW, slackNotifier },
      makeMonitor({
        status: "up",
        snoozedUntil: new Date("2026-06-01T11:59:59Z"),
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      }),
      failing,
    );

    expect(slackNotifier).toHaveBeenCalledTimes(1);
  });

  it("schedules the first alert reminder when an incident opens with a reminder policy", async () => {
    const { db, values } = makeDb();
    await processCheck(
      {
        db,
        now: () => NOW,
        channelLookup: undefined,
      },
      makeMonitor({ status: "up", alertReminderMinutes: 15, maxReminders: 3 }),
      failing,
    );
    // 2nd insert is the incident row (1st is the check row)
    expect(values).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        monitorId: "11111111-1111-1111-1111-111111111111",
        nextReminderAt: new Date("2026-06-01T12:15:00Z"),
      }),
    );
  });

  it("does not schedule reminders when the policy is off", async () => {
    const { db, values } = makeDb();
    await processCheck(
      { db, now: () => NOW },
      makeMonitor({ status: "up", alertReminderMinutes: null, maxReminders: 3 }),
      failing,
    );
    expect(values).toHaveBeenNthCalledWith(2, expect.objectContaining({ nextReminderAt: null }));
  });
});

describe("processReminder — reminder notifications and escalation", () => {
  const monitor = makeMonitor({
    status: "down",
    alertReminderMinutes: 15,
    maxReminders: 3,
    escalationChannelId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
  });

  function due(overrides: Partial<DueReminder> = {}): DueReminder {
    return {
      incidentId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      monitor,
      reminderNumber: 1,
      incidentKind: "availability",
      incidentMessage: "HTTP 500",
      incidentStartedAt: new Date("2026-06-01T11:45:00Z"),
      nextReminderAt: new Date("2026-06-01T12:30:00Z"),
      ...overrides,
    };
  }

  function escalationChannel() {
    return makeChannel({
      id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      name: "Escalation",
      type: "discord",
      slackWebhookUrl: null,
      discordWebhookUrl: "https://discord.com/api/webhooks/1/esc",
      notifyOn: "recovery_only",
    });
  }

  it("re-notifies channels with reminder metadata and notifies the escalation channel with reminder #1", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const discordNotifier = vi.fn().mockResolvedValue(true);
    const channelLookup = vi.fn().mockResolvedValue([makeChannel()]);
    const escalationChannelLookup = vi.fn().mockResolvedValue(escalationChannel());

    const result = await processReminder(
      { db, slackNotifier, discordNotifier, channelLookup, escalationChannelLookup },
      due({ reminderNumber: 1 }),
    );

    expect(result).toMatchObject({ suppressed: false, reminderNumber: 1, escalated: true });
    expect(escalationChannelLookup).toHaveBeenCalledWith(
      expect.objectContaining({ id: monitor.id }),
      monitor.escalationChannelId,
    );
    // linked Slack channel receives event "reminder" + reminder metadata
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    const [url, info, event, outcome, options, link, reminder] = slackNotifier.mock.calls[0]!;
    expect(url).toBe("https://hooks.slack.com/services/T/B/X");
    expect(info).toMatchObject({ name: "example", type: "http" });
    expect(event).toBe("reminder");
    expect(outcome).toEqual({ responseTimeMs: null, error: "HTTP 500" });
    expect(options).toEqual({});
    expect(link).toBeUndefined();
    expect(reminder).toEqual({ number: 1, max: 3, intervalMinutes: 15, escalated: true });
    // escalation channel delivered even though its notify_on is recovery_only
    expect(discordNotifier).toHaveBeenCalledTimes(1);
    expect(discordNotifier.mock.calls[0]![0]).toBe("https://discord.com/api/webhooks/1/esc");
    expect(discordNotifier.mock.calls[0]![2]).toBe("reminder");
    expect(discordNotifier.mock.calls[0]![6]).toEqual({
      number: 1,
      max: 3,
      intervalMinutes: 15,
      escalated: true,
    });
    // in-app bell reminder event
    expect(insertUserEventsForWorkspace).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ type: "incident.reminder", title: "Reminder: example is still down" }),
    );
  });

  it("does not escalate again on later reminders", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const discordNotifier = vi.fn().mockResolvedValue(true);
    const escalationChannelLookup = vi.fn().mockResolvedValue(escalationChannel());
    const channelLookup = vi.fn().mockResolvedValue([makeChannel()]);

    const result = await processReminder(
      { db, slackNotifier, discordNotifier, channelLookup, escalationChannelLookup },
      due({ reminderNumber: 2 }),
    );

    expect(result).toMatchObject({ suppressed: false, reminderNumber: 2, escalated: false });
    expect(escalationChannelLookup).not.toHaveBeenCalled();
    expect(discordNotifier).not.toHaveBeenCalled();
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(slackNotifier.mock.calls[0]![6]).toEqual({
      number: 2,
      max: 3,
      intervalMinutes: 15,
      escalated: false,
    });
  });

  it("dedupes when the escalation channel is already a linked alerting channel", async () => {
    const { db } = makeDb();
    const discordNotifier = vi.fn().mockResolvedValue(true);
    const linked = await escalationChannel();
    const result = await processReminder(
      {
        db,
        discordNotifier,
        channelLookup: vi.fn().mockResolvedValue([{ ...linked, notifyOn: "down_only" }]),
        escalationChannelLookup: vi.fn().mockResolvedValue(linked),
      },
      due({ reminderNumber: 1 }),
    );
    expect(result.escalated).toBe(true);
    expect(discordNotifier).toHaveBeenCalledTimes(1);
  });

  it("skips all notifications when the monitor was snoozed after the claim", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const result = await processReminder(
      {
        db,
        slackNotifier,
        now: () => new Date("2026-06-01T12:00:00Z"),
        channelLookup: vi.fn().mockResolvedValue([makeChannel()]),
      },
      due({
        monitor: {
          ...monitor,
          snoozedUntil: new Date("2026-06-01T13:00:00Z"),
        },
      }),
    );
    expect(result).toEqual({ suppressed: true, reminderNumber: 1, escalated: false });
    expect(slackNotifier).not.toHaveBeenCalled();
    expect(insertUserEventsForWorkspace).not.toHaveBeenCalled();
  });

  it("sends legacy flat fields + email reminders with reminder metadata", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const telegramNotifier = vi.fn().mockResolvedValue(true);
    const emailNotifier = vi.fn().mockResolvedValue(true);
    await processReminder(
      { db, slackNotifier, telegramNotifier, emailNotifier },
      due({
        reminderNumber: 1,
        monitor: {
          ...monitor,
          escalationChannelId: null,
          slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
          telegramChatId: "-100123",
          notifyEmail: "ops@example.com",
        },
      }),
    );
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(telegramNotifier).toHaveBeenCalledTimes(1);
    expect(telegramNotifier.mock.calls[0]![2]).toBe("reminder");
    expect(telegramNotifier.mock.calls[0]![6]).toEqual({
      number: 1,
      max: 3,
      intervalMinutes: 15,
      escalated: false,
    });
    expect(emailNotifier).toHaveBeenCalledTimes(1);
    expect(emailNotifier.mock.calls[0]![2]).toBe("reminder");
    expect(emailNotifier.mock.calls[0]![3]).toBe("HTTP 500");
    expect(emailNotifier.mock.calls[0]![6]).toEqual({
      number: 1,
      max: 3,
      intervalMinutes: 15,
      escalated: false,
    });
  });

  it("handles escalation channel lookup failures gracefully", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const warn = vi.fn();
    const result = await processReminder(
      {
        db,
        slackNotifier,
        logger: { warn, debug: vi.fn() } as never,
        channelLookup: vi.fn().mockResolvedValue([makeChannel()]),
        escalationChannelLookup: vi.fn().mockRejectedValue(new Error("db down")),
      },
      due(),
    );
    expect(result).toMatchObject({ suppressed: false, escalated: false });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ monitorId: monitor.id }),
      "escalation channel lookup failed",
    );
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(slackNotifier.mock.calls[0]![6]).toMatchObject({ escalated: false });
  });

  it("passes reminder metadata through webhook channel dispatch", async () => {
    const webhookChannelNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, webhookChannelNotifier },
      makeChannel({
        type: "webhook",
        slackWebhookUrl: null,
        webhookUrl: "https://hooks.example/x",
        webhookSecret: "s3cret",
      }),
      { id: "m1", name: "example", target: "https://example.com", type: "http" },
      "reminder",
      { responseTimeMs: null, error: "HTTP 500" },
      undefined,
      null,
      { number: 2, max: 3, intervalMinutes: 15, escalated: false },
    );
    expect(sent).toBe(true);
    expect(webhookChannelNotifier).toHaveBeenCalledWith(
      "https://hooks.example/x",
      { id: "m1", name: "example", target: "https://example.com", type: "http" },
      "reminder",
      { responseTimeMs: null, error: "HTTP 500" },
      {
        secret: "s3cret",
        reminder: { number: 2, max: 3, intervalMinutes: 15, escalated: false },
      },
    );
  });
});

describe("dispatchChannel — generic webhook + discord types", () => {
  const info = { id: "m1", name: "example", target: "https://example.com", type: "http" };
  const outcome = { responseTimeMs: null, error: "HTTP 500" };

  it("routes webhook channels to the generic webhook sender with the channel secret", async () => {
    const webhookChannelNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, webhookChannelNotifier },
      makeChannel({ type: "webhook", slackWebhookUrl: null, webhookUrl: "https://hooks.example/x", webhookSecret: "s3cret" }),
      info,
      "opened",
      outcome,
      "https://dash/monitors/m1",
    );
    expect(sent).toBe(true);
    expect(webhookChannelNotifier).toHaveBeenCalledWith(
      "https://hooks.example/x",
      info,
      "opened",
      outcome,
      { secret: "s3cret" },
    );
  });

  it("routes discord channels to the discord sender with the link", async () => {
    const discordNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, discordNotifier },
      makeChannel({ type: "discord", slackWebhookUrl: null, discordWebhookUrl: "https://discord.com/api/webhooks/1/abc" }),
      info,
      "resolved",
      { responseTimeMs: 42, error: null },
      "https://dash/monitors/m1",
    );
    expect(sent).toBe(true);
    expect(discordNotifier).toHaveBeenCalledWith(
      "https://discord.com/api/webhooks/1/abc",
      info,
      "resolved",
      { responseTimeMs: 42, error: null },
      {},
      "https://dash/monitors/m1",
    );
  });

  it("skips webhook channels without a URL", async () => {
    const webhookChannelNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, webhookChannelNotifier },
      makeChannel({ type: "webhook", slackWebhookUrl: null, webhookUrl: null }),
      info,
      "opened",
      outcome,
    );
    expect(sent).toBe(false);
    expect(webhookChannelNotifier).not.toHaveBeenCalled();
  });

  it("skips discord channels without a URL", async () => {
    const discordNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, discordNotifier },
      makeChannel({ type: "discord", slackWebhookUrl: null, discordWebhookUrl: null }),
      info,
      "opened",
      outcome,
    );
    expect(sent).toBe(false);
    expect(discordNotifier).not.toHaveBeenCalled();
  });
});

describe("processCheck — notify_on channel preferences", () => {
  it("delivers down incidents to down_only|all channels, not recovery_only", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const channelLookup = vi.fn().mockResolvedValue([
      makeChannel({ id: "11111111-0000-0000-0000-000000000001", name: "Alerting", notifyOn: "down_only" }),
      makeChannel({ id: "11111111-0000-0000-0000-000000000002", name: "Everything", notifyOn: "all" }),
      makeChannel({ id: "11111111-0000-0000-0000-000000000003", name: "Postmortem", notifyOn: "recovery_only" }),
    ]);
    await processCheck(
      { db, slackNotifier, channelLookup },
      makeMonitor({ status: "up" }),
      async () => fail("HTTP 500"),
    );
    expect(slackNotifier).toHaveBeenCalledTimes(2); // down_only + all, not recovery_only
  });

  it("delivers recoveries to recovery_only|all channels, not down_only", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const channelLookup = vi.fn().mockResolvedValue([
      makeChannel({ id: "11111111-0000-0000-0000-000000000001", name: "Alerting", notifyOn: "down_only" }),
      makeChannel({ id: "11111111-0000-0000-0000-000000000002", name: "Everything", notifyOn: "all" }),
      makeChannel({ id: "11111111-0000-0000-0000-000000000003", name: "Postmortem", notifyOn: "recovery_only" }),
    ]);
    await processCheck(
      { db, slackNotifier, channelLookup },
      makeMonitor({ status: "down" }),
      async () => ok,
    );
    expect(slackNotifier).toHaveBeenCalledTimes(2); // recovery_only + all, not down_only
  });

  it("keeps the legacy flat-field path firing regardless of channel preferences", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const channelLookup = vi.fn().mockResolvedValue([
      makeChannel({ name: "Alerting", notifyOn: "down_only" }),
    ]);
    // recovery event: the linked down_only channel is filtered, but the
    // legacy flat field keeps firing — legacy behavior is untouched.
    await processCheck(
      { db, slackNotifier, channelLookup },
      makeMonitor({ status: "down", slackWebhookUrl: "https://hooks.slack.com/services/LEGACY/X" }),
      async () => ok,
    );
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(slackNotifier.mock.calls[0]![0]).toBe("https://hooks.slack.com/services/LEGACY/X");
  });
});

describe("processCheck — push (heartbeat) expiry", () => {
  const late = (staleSec: number, allowedSec: number) =>
    ({
      ok: false,
      responseTimeMs: null,
      error: `no heartbeat received for ${staleSec}s (expected within ${allowedSec}s)`,
    }) as const;
  const fresh = { ok: true, responseTimeMs: null, message: "heartbeat received" } as const;

  it("opens ONE incident on lateness (threshold 1) — not repeatedly on later evaluations", async () => {
    const { db, set, insert } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const monitor = makeMonitor({
      type: "push",
      failureThreshold: 1,
      slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
    });

    // first overdue evaluation: down + incident + notification
    await processCheck({ db, slackNotifier }, monitor, async () => late(180, 120));
    expect(set).toHaveBeenCalledWith({ status: "down", consecutiveFailures: 1, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(2); // check row + incident row
    expect(slackNotifier).toHaveBeenCalledTimes(1);

    // scheduler re-evaluates later: still no heartbeat — nothing new happens
    await processCheck(
      { db, slackNotifier },
      makeMonitor({ ...monitor, status: "down", consecutiveFailures: 1 }),
      async () => late(600, 120),
    );
    expect(insert).toHaveBeenCalledTimes(3); // only another failed check row
    expect(slackNotifier).toHaveBeenCalledTimes(1); // no duplicate notification
  });

  it("applies failureThreshold to lateness like any other check type", async () => {
    const { db, set, insert } = makeDb();
    const monitor = makeMonitor({ type: "push", failureThreshold: 3 });

    await processCheck({ db }, monitor, async () => late(180, 120));
    await processCheck(
      { db },
      makeMonitor({ ...monitor, consecutiveFailures: 1 }),
      async () => late(300, 120),
    );

    expect(set).toHaveBeenLastCalledWith({ status: "up", consecutiveFailures: 2, consecutiveSlow: 0 }); // still up below threshold
    expect(insert).toHaveBeenCalledTimes(2); // check rows only

    await processCheck(
      { db },
      makeMonitor({ ...monitor, consecutiveFailures: 2 }),
      async () => late(420, 120),
    );
    expect(set).toHaveBeenLastCalledWith({ status: "down", consecutiveFailures: 3, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(4); // 3 check rows + incident row
  });

  it("a late ping that finally arrives closes the incident and notifies recovery", async () => {
    const { db, set, insert } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const emailNotifier = vi.fn().mockResolvedValue(true);
    const monitor = makeMonitor({
      type: "push",
      status: "down",
      consecutiveFailures: 2,
      slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      notifyEmail: "ops@example.com",
    });

    // the ping endpoint only records; the worker's recovery claim evaluates ok
    await processCheck({ db, slackNotifier, emailNotifier }, monitor, async () => fresh);

    expect(set).toHaveBeenCalledWith({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(1); // ok check row only — no new incident
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(slackNotifier.mock.calls[0]![2]).toBe("resolved");
    expect(emailNotifier.mock.calls[0]![2]).toBe("resolved");
  });

  it("promotes a pending monitor to up on the first recovered heartbeat evaluation", async () => {
    const { db, set } = makeDb();
    const monitor = makeMonitor({ type: "push", status: "pending", lastPushedAt: new Date() });

    await processCheck({ db }, monitor, async () => fresh);

    expect(set).toHaveBeenCalledWith({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
  });
});

// ---- notify_on filter + webhook/discord channel types ----

describe("shouldNotifyFor — per-channel notify_on matrix", () => {
  const matrix: Array<[string | undefined, "opened" | "resolved", boolean]> = [
    ["all", "opened", true],
    ["all", "resolved", true],
    ["down_only", "opened", true],
    ["down_only", "resolved", false],
    ["recovery_only", "opened", false],
    ["recovery_only", "resolved", true],
    // default / unknown values behave like 'all' (channels created before the preference)
    [undefined, "opened", true],
    [undefined, "resolved", true],
  ];
  for (const [notifyOn, event, expected] of matrix) {
    it(`notify_on=${String(notifyOn)} + ${event} → ${expected ? "notify" : "skip"}`, () => {
      expect(shouldNotifyFor(notifyOn, event)).toBe(expected);
    });
  }
});

describe("dispatchChannel — webhook and discord channel types", () => {
  const info = { id: "m1", name: "example", target: "https://example.com", type: "http" };
  const outcome = { responseTimeMs: 42, error: null };

  it("dispatches a generic webhook channel with the channel secret", async () => {
    const webhookChannelNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, webhookChannelNotifier },
      makeChannel({
        type: "webhook",
        slackWebhookUrl: null,
        webhookUrl: "https://hooks.example.com/x",
        webhookSecret: "s3cret",
      }),
      info,
      "opened",
      outcome,
    );
    expect(sent).toBe(true);
    expect(webhookChannelNotifier).toHaveBeenCalledWith(
      "https://hooks.example.com/x",
      info,
      "opened",
      outcome,
      { secret: "s3cret" },
    );
  });

  it("dispatches a discord channel with the shared sender and link", async () => {
    const discordNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, discordNotifier },
      makeChannel({
        type: "discord",
        slackWebhookUrl: null,
        discordWebhookUrl: "https://discord.com/api/webhooks/1/abc",
      }),
      info,
      "resolved",
      outcome,
      "https://dash.example/monitors/m1",
    );
    expect(sent).toBe(true);
    expect(discordNotifier).toHaveBeenCalledWith(
      "https://discord.com/api/webhooks/1/abc",
      info,
      "resolved",
      outcome,
      {},
      "https://dash.example/monitors/m1",
    );
  });

  it("skips down_only channels on recovery and recovery_only channels on down (silent preference skip)", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);

    // down_only channel + recovery event → skipped, channelLookup still resolved
    await processCheck(
      { db, slackNotifier, channelLookup: vi.fn().mockResolvedValue([makeChannel({ notifyOn: "down_only" })]) },
      makeMonitor({ status: "down" }),
      async () => ok,
    );
    expect(slackNotifier).not.toHaveBeenCalled();

    // recovery_only channel + down event → skipped
    await processCheck(
      { db, slackNotifier, channelLookup: vi.fn().mockResolvedValue([makeChannel({ notifyOn: "recovery_only" })]) },
      makeMonitor({ status: "up" }),
      async () => fail(),
    );
    expect(slackNotifier).not.toHaveBeenCalled();

    // 'all' channel (default) → still delivered on both events
    await processCheck(
      { db, slackNotifier, channelLookup: vi.fn().mockResolvedValue([makeChannel()]) },
      makeMonitor({ status: "up" }),
      async () => fail(),
    );
    expect(slackNotifier).toHaveBeenCalledTimes(1);
  });
});

describe("processCheck — response-time degraded state", () => {
  const success = (responseTimeMs: number) => async () => ({ ok: true, responseTimeMs, error: null });
  const degradedMonitor = (overrides: Partial<Monitor> = {}) =>
    makeMonitor({
      status: "up",
      responseTimeThresholdMs: 500,
      responseTimeThresholdConsecutive: 3,
      consecutiveSlow: 0,
      slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      ...overrides,
    });

  it("records slow checks as availability-OK with slow=true", async () => {
    const { db, set, insert, values } = makeDb();
    await processCheck(
      { db },
      degradedMonitor({ consecutiveSlow: 1 }),
      success(900),
    );

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, responseTimeMs: 900, slow: true }),
    );
    expect(set).toHaveBeenCalledWith({
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 2,
    });
    expect(insert).toHaveBeenCalledTimes(1); // check row only — still up below threshold
  });

  it("flips up → degraded on the Nth consecutive slow check and opens one performance incident", async () => {
    const { db, set, insert, values } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);
    const monitor = degradedMonitor({ consecutiveSlow: 2 });

    await processCheck(
      { db, slackNotifier, subscriberNotifier },
      monitor,
      success(900),
    );

    expect(set).toHaveBeenCalledWith({
      status: "degraded",
      consecutiveFailures: 0,
      consecutiveSlow: 3,
    });
    expect(insert).toHaveBeenCalledTimes(2); // check row + performance incident row
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "performance" }),
    );
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("900 ms exceeded the 500 ms threshold"),
      }),
    );
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(slackNotifier.mock.calls[0]![2]).toBe("opened");
    expect(slackNotifier.mock.calls[0]![3]).toMatchObject({
      responseTimeMs: 900,
      kind: "performance",
    });
    expect(subscriberNotifier).toHaveBeenCalledWith(
      monitor,
      "opened",
      expect.stringContaining("900 ms exceeded the 500 ms threshold"),
      "performance",
    );
  });

  it("does not open duplicate performance incidents on further slow checks", async () => {
    const { db, set, insert } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, slackNotifier },
      degradedMonitor({ status: "degraded", consecutiveSlow: 3 }),
      success(1200),
    );

    expect(set).toHaveBeenCalledWith({
      status: "degraded",
      consecutiveFailures: 0,
      consecutiveSlow: 4,
    });
    expect(insert).toHaveBeenCalledTimes(1); // check row only
    expect(slackNotifier).not.toHaveBeenCalled();
  });

  it("flips degraded → up on a fast success, resolves the performance incident and notifies recovery", async () => {
    const { db, set, insert } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);

    await processCheck(
      { db, slackNotifier, subscriberNotifier },
      degradedMonitor({ status: "degraded", consecutiveSlow: 3 }),
      success(100),
    );

    expect(set).toHaveBeenCalledWith({
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
    });
    expect(db.setCalls).toContainEqual({ resolvedAt: expect.any(Date), nextReminderAt: null });
    expect(insert).toHaveBeenCalledTimes(1); // check row only — resolution updates, no new incident
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(slackNotifier.mock.calls[0]![2]).toBe("resolved");
    expect(slackNotifier.mock.calls[0]![3]).toMatchObject({
      responseTimeMs: 100,
      kind: "performance",
    });
    expect(subscriberNotifier).toHaveBeenCalledWith(
      expect.objectContaining({ id: monitorId() }),
      "resolved",
      null,
      "performance",
    );
  });

  it("escalates degraded → down: resolves performance, opens availability and notifies only the outage", async () => {
    const { db, set, insert, values } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const monitor = degradedMonitor({
      status: "degraded",
      failureThreshold: 2,
      consecutiveFailures: 1,
      consecutiveSlow: 3,
    });

    await processCheck({ db, slackNotifier }, monitor, async () => fail("HTTP 500"));

    expect(set).toHaveBeenCalledWith({
      status: "down",
      consecutiveFailures: 2,
      consecutiveSlow: 0,
    });
    expect(db.setCalls).toContainEqual({ resolvedAt: expect.any(Date), nextReminderAt: null });
    expect(insert).toHaveBeenCalledTimes(2); // check row + availability incident row
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "availability", message: "HTTP 500" }),
    );
    expect(values).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "performance" }));
    expect(slackNotifier).toHaveBeenCalledTimes(1); // no misleading "back to normal" notice
    expect(slackNotifier.mock.calls[0]![2]).toBe("opened");
    expect(slackNotifier.mock.calls[0]![3]).toEqual({ responseTimeMs: null, error: "HTTP 500" });
  });

  it("keeps degraded and resets the slow streak for failures below the failure threshold", async () => {
    const { db, set, insert } = makeDb();
    await processCheck(
      { db },
      degradedMonitor({
        status: "degraded",
        failureThreshold: 3,
        consecutiveFailures: 0,
        consecutiveSlow: 3,
      }),
      async () => fail("HTTP 502"),
    );

    expect(set).toHaveBeenCalledWith({
      status: "degraded",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
    });
    expect(insert).toHaveBeenCalledTimes(1); // check row only
  });

  it("ignores the response-time threshold when the check reports no response time", async () => {
    const { db, set, insert } = makeDb();
    await processCheck(
      { db },
      degradedMonitor({ type: "push", target: "push", consecutiveSlow: 2 }),
      async () => ({ ok: true, responseTimeMs: null, error: null }),
    );
    // the stale slow streak resets, but the monitor never becomes degraded
    expect(set).toHaveBeenCalledWith({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
    expect(insert).toHaveBeenCalledTimes(1);
  });
});

function monitorId(): string {
  return "11111111-1111-1111-1111-111111111111";
}
describe("dispatchChannel — ntfy, Gotify, Microsoft Teams and PagerDuty", () => {
  const info = { id: "m1", name: "example", target: "https://example.com", type: "http" };
  const outcome = { responseTimeMs: null, error: "HTTP 500" };

  it("dispatches ntfy with server URL, topic, token, priority, tags and link", async () => {
    const ntfyNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, ntfyNotifier },
      makeChannel({
        type: "ntfy",
        slackWebhookUrl: null,
        ntfyServerUrl: "https://ntfy.example.com",
        ntfyTopic: "ops_alerts",
        ntfyToken: "tk_secret",
        ntfyPriority: 4,
        ntfyTags: "warning,rotating_light",
      }),
      info,
      "opened",
      outcome,
      "https://dash/monitors/m1",
    );
    expect(sent).toBe(true);
    expect(ntfyNotifier).toHaveBeenCalledWith(
      {
        serverUrl: "https://ntfy.example.com",
        topic: "ops_alerts",
        token: "tk_secret",
        priority: 4,
        tags: "warning,rotating_light",
      },
      info,
      "opened",
      outcome,
      {},
      "https://dash/monitors/m1",
    );
  });

  it("dispatches gotify with server URL, app token and priority", async () => {
    const gotifyNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, gotifyNotifier },
      makeChannel({
        type: "gotify",
        slackWebhookUrl: null,
        gotifyServerUrl: "https://gotify.example.com",
        gotifyAppToken: "A.secret",
        gotifyPriority: 8,
      }),
      info,
      "resolved",
      { responseTimeMs: 42, error: null },
      "https://dash/monitors/m1",
    );
    expect(sent).toBe(true);
    expect(gotifyNotifier).toHaveBeenCalledWith(
      { serverUrl: "https://gotify.example.com", appToken: "A.secret", priority: 8 },
      info,
      "resolved",
      { responseTimeMs: 42, error: null },
      {},
      "https://dash/monitors/m1",
    );
  });

  it("dispatches Microsoft Teams webhook", async () => {
    const teamsNotifier = vi.fn().mockResolvedValue(true);
    const sent = await dispatchChannel(
      { db: {} as Db, teamsNotifier },
      makeChannel({
        type: "teams",
        slackWebhookUrl: null,
        teamsWebhookUrl: "https://contoso.webhook.office.com/webhookb2/abc",
      }),
      info,
      "opened",
      outcome,
      "https://dash/monitors/m1",
    );
    expect(sent).toBe(true);
    expect(teamsNotifier).toHaveBeenCalledWith(
      "https://contoso.webhook.office.com/webhookb2/abc",
      info,
      "opened",
      outcome,
      {},
      "https://dash/monitors/m1",
    );
  });

  it("dispatches PagerDuty with the routing key on trigger and resolve events", async () => {
    const pagerdutyNotifier = vi.fn().mockResolvedValue(true);
    const channel = makeChannel({
      type: "pagerduty",
      slackWebhookUrl: null,
      pagerdutyRoutingKey: "0123456789abcdef0123456789abcdef",
    });
    await dispatchChannel({ db: {} as Db, pagerdutyNotifier }, channel, info, "opened", outcome, "https://dash/m1");
    await dispatchChannel(
      { db: {} as Db, pagerdutyNotifier },
      channel,
      info,
      "resolved",
      { responseTimeMs: 5, error: null },
      "https://dash/m1",
    );
    expect(pagerdutyNotifier).toHaveBeenNthCalledWith(
      1,
      { routingKey: "0123456789abcdef0123456789abcdef" },
      info,
      "opened",
      outcome,
      {},
      "https://dash/m1",
    );
    expect(pagerdutyNotifier).toHaveBeenNthCalledWith(
      2,
      { routingKey: "0123456789abcdef0123456789abcdef" },
      info,
      "resolved",
      { responseTimeMs: 5, error: null },
      {},
      "https://dash/m1",
    );
  });

  it("skips incomplete configs for the new channel types without calling senders", async () => {
    const ntfyNotifier = vi.fn().mockResolvedValue(true);
    const gotifyNotifier = vi.fn().mockResolvedValue(true);
    const teamsNotifier = vi.fn().mockResolvedValue(true);
    const pagerdutyNotifier = vi.fn().mockResolvedValue(true);
    const deps = { db: {} as Db, ntfyNotifier, gotifyNotifier, teamsNotifier, pagerdutyNotifier };

    expect(await dispatchChannel(deps, makeChannel({ type: "ntfy", slackWebhookUrl: null }), info, "opened", outcome)).toBe(false);
    expect(await dispatchChannel(deps, makeChannel({ type: "gotify", slackWebhookUrl: null }), info, "opened", outcome)).toBe(false);
    expect(await dispatchChannel(deps, makeChannel({ type: "teams", slackWebhookUrl: null }), info, "opened", outcome)).toBe(false);
    expect(await dispatchChannel(deps, makeChannel({ type: "pagerduty", slackWebhookUrl: null }), info, "opened", outcome)).toBe(false);

    expect(ntfyNotifier).not.toHaveBeenCalled();
    expect(gotifyNotifier).not.toHaveBeenCalled();
    expect(teamsNotifier).not.toHaveBeenCalled();
    expect(pagerdutyNotifier).not.toHaveBeenCalled();
  });

  it("warns but does not throw when a new-type sender fails", async () => {
    const warn = vi.fn();
    const ntfyNotifier = vi.fn().mockResolvedValue(false);
    const sent = await dispatchChannel(
      { db: {} as Db, ntfyNotifier, logger: { warn } as never },
      makeChannel({ type: "ntfy", slackWebhookUrl: null, ntfyServerUrl: "https://ntfy.sh", ntfyTopic: "t" }),
      info,
      "opened",
      outcome,
    );
    expect(sent).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ monitorId: "m1", channelId: "cccccccc-cccc-cccc-cccc-cccccccccccc" }),
      "ntfy channel notification could not be delivered",
    );
  });
});
// The in-app fan-out op is imported directly from @staysgreen/db; spy on
// it so tests can assert the event payload instead of raw SQL.
