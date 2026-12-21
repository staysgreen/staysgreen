import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db, Monitor } from "@staysgreen/db";

vi.mock("@staysgreen/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@staysgreen/db")>();
  return {
    ...actual,
    applyRegionalCheck: vi.fn(),
    insertUserEventsForWorkspace: vi.fn().mockResolvedValue(1),
    recordCheck: vi.fn().mockResolvedValue(undefined),
    setMonitorSslExpiry: vi.fn().mockResolvedValue(undefined),
    setMonitorDomainExpiry: vi.fn().mockResolvedValue(undefined),
    openIncident: vi.fn().mockResolvedValue("incident-opened"),
    setMonitorCheckState: vi.fn().mockResolvedValue(undefined),
    resolveOpenIncidents: vi.fn().mockResolvedValue(["incident-resolved"]),
  };
});

import {
  applyRegionalCheck,
  insertUserEventsForWorkspace,
  openIncident,
  recordCheck,
  resolveOpenIncidents,
  setMonitorCheckState,
  setMonitorDomainExpiry,
  setMonitorSslExpiry,
} from "@staysgreen/db";
import { processCheck } from "./processor";

const applyRegionalCheckMock = applyRegionalCheck as unknown as ReturnType<typeof vi.fn>;
const recordCheckMock = recordCheck as unknown as ReturnType<typeof vi.fn>;
const openIncidentMock = openIncident as unknown as ReturnType<typeof vi.fn>;
const setStateMock = setMonitorCheckState as unknown as ReturnType<typeof vi.fn>;
const resolveIncidentsMock = resolveOpenIncidents as unknown as ReturnType<typeof vi.fn>;
const userEventsMock = insertUserEventsForWorkspace as unknown as ReturnType<typeof vi.fn>;
const sslExpiryMock = setMonitorSslExpiry as unknown as ReturnType<typeof vi.fn>;
const domainExpiryMock = setMonitorDomainExpiry as unknown as ReturnType<typeof vi.fn>;

function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    userId: null,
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
    minFailedRegions: 2,
    responseTimeThresholdMs: null,
    responseTimeThresholdConsecutive: 3,
    consecutiveSlow: 0,
    notifyEmail: null,
    slackWebhookUrl: null,
    telegramChatId: null,
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
    domainExpiresAt: null,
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

function transition(overrides: Record<string, unknown> = {}) {
  return {
    region: "eu-west",
    regionStatus: "down",
    regionConsecutiveFailures: 1,
    regionConsecutiveSlow: 0,
    status: "down",
    consecutiveFailures: 1,
    consecutiveSlow: 0,
    incident: "open",
    incidentKind: "availability",
    incidents: [{ action: "open", kind: "availability" }],
    failedRegions: ["eu-west"],
    degradedRegions: [],
    activeRegions: ["eu-west"],
    ...overrides,
  };
}

const db = { transaction: vi.fn() } as unknown as Db;
const ok = { ok: true, responseTimeMs: 25, error: null };
const fail = { ok: false, responseTimeMs: null, error: "HTTP 500" };

beforeEach(() => {
  vi.clearAllMocks();
  userEventsMock.mockResolvedValue(1);
  recordCheckMock.mockResolvedValue(undefined);
  openIncidentMock.mockResolvedValue("incident-opened");
  resolveIncidentsMock.mockResolvedValue(["incident-resolved"]);
});

describe("processCheck — regional probe path", () => {
  it("records the check with region + slow flag and delegates consensus to applyRegionalCheck", async () => {
    applyRegionalCheckMock.mockResolvedValue(
      transition({ incident: null, incidentKind: null, incidents: [], status: "up" }),
    );
    await processCheck({ db, region: "eu-west" }, makeMonitor(), async () => fail);

    expect(recordCheckMock).toHaveBeenCalledWith(db, expect.any(String), { ...fail, slow: false }, "eu-west");
    expect(applyRegionalCheckMock).toHaveBeenCalledWith(db, {
      monitorId: "11111111-1111-1111-1111-111111111111",
      region: "eu-west",
      outcome: { ...fail, slow: false },
      now: expect.any(Date),
    });
    // legacy single-probe state/incident helpers are not used
    expect(setStateMock).not.toHaveBeenCalled();
    expect(openIncidentMock).not.toHaveBeenCalled();
    expect(resolveIncidentsMock).not.toHaveBeenCalled();
  });

  it("does not send notifications when consensus has no transition", async () => {
    applyRegionalCheckMock.mockResolvedValue(
      transition({ incident: null, incidentKind: null, incidents: [] }),
    );
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);
    await processCheck(
      { db, region: "eu-west", slackNotifier, subscriberNotifier },
      makeMonitor({ slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" }),
      async () => fail,
    );
    expect(slackNotifier).not.toHaveBeenCalled();
    expect(subscriberNotifier).not.toHaveBeenCalled();
    expect(userEventsMock).not.toHaveBeenCalled();
  });

  it("opens the incident and notifies once when consensus returns an availability open directive", async () => {
    applyRegionalCheckMock.mockResolvedValue(transition());
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const emailNotifier = vi.fn().mockResolvedValue(true);
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);
    const channelLookup = vi.fn().mockResolvedValue([]);
    await processCheck(
      {
        db,
        region: "eu-west",
        slackNotifier,
        emailNotifier,
        subscriberNotifier,
        channelLookup,
      },
      makeMonitor({
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
        notifyEmail: "ops@example.com",
      }),
      async () => fail,
    );

    expect(openIncidentMock).toHaveBeenCalledTimes(1);
    expect(openIncidentMock).toHaveBeenCalledWith(
      db,
      expect.any(String),
      "HTTP 500",
      "availability",
      expect.any(Object),
    );
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(slackNotifier.mock.calls[0]![2]).toBe("opened");
    expect(emailNotifier).toHaveBeenCalledTimes(1);
    expect(subscriberNotifier).toHaveBeenCalledWith(expect.anything(), "opened", "HTTP 500");
    expect(userEventsMock).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ type: "incident.opened" }),
    );
  });

  it("handles a regional performance (degraded) directive through the shared notification pipeline", async () => {
    applyRegionalCheckMock.mockResolvedValue(
      transition({
        status: "degraded",
        incident: "open",
        incidentKind: "performance",
        incidents: [{ action: "open", kind: "performance" }],
      }),
    );
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);
    const body = { ok: true, responseTimeMs: 900, error: null };
    await processCheck(
      {
        db,
        region: "eu-west",
        subscriberNotifier,
        now: () => new Date("2026-06-01T12:00:00Z"),
      },
      makeMonitor({ responseTimeThresholdMs: 500, responseTimeThresholdConsecutive: 3 }),
      async () => body,
    );

    expect(recordCheckMock).toHaveBeenCalledWith(db, expect.any(String), { ...body, slow: true }, "eu-west");
    expect(applyRegionalCheckMock).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        outcome: { ...body, slow: true },
        now: new Date("2026-06-01T12:00:00Z"),
      }),
    );
    expect(openIncidentMock).toHaveBeenCalledWith(
      db,
      expect.any(String),
      "Response time 900 ms exceeded the 500 ms threshold",
      "performance",
      expect.any(Object),
    );
    expect(subscriberNotifier).toHaveBeenCalledWith(
      expect.anything(),
      "opened",
      "Response time 900 ms exceeded the 500 ms threshold",
      "performance",
    );
    expect(userEventsMock).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ title: "example is degraded" }),
    );
  });

  it("resolves the matching incident kind on a regional close directive", async () => {
    applyRegionalCheckMock.mockResolvedValue(
      transition({
        status: "up",
        regionStatus: "up",
        incident: "close",
        incidentKind: "availability",
        incidents: [{ action: "close", kind: "availability" }],
      }),
    );
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const subscriberNotifier = vi.fn().mockResolvedValue(undefined);
    await processCheck(
      { db, region: "eu-west", slackNotifier, subscriberNotifier },
      makeMonitor({ slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" }),
      async () => ok,
    );
    expect(resolveIncidentsMock).toHaveBeenCalledWith(
      db,
      expect.any(String),
      expect.objectContaining({ kind: "availability" }),
    );
    expect(slackNotifier.mock.calls[0]![2]).toBe("resolved");
    expect(subscriberNotifier).toHaveBeenCalledWith(expect.anything(), "resolved", null);
  });

  it("suppresses regional notifications while snoozed but still processes the directive", async () => {
    applyRegionalCheckMock.mockResolvedValue(transition());
    const slackNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      {
        db,
        region: "eu-west",
        slackNotifier,
        now: () => new Date("2026-06-01T12:00:00Z"),
      },
      makeMonitor({
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
        snoozedUntil: new Date("2026-06-01T13:00:00Z"),
      }),
      async () => fail,
    );
    expect(openIncidentMock).toHaveBeenCalledTimes(1);
    expect(slackNotifier).not.toHaveBeenCalled();
  });

  it("records the check (with region) but freezes transitions during maintenance", async () => {
    const slackNotifier = vi.fn().mockResolvedValue(true);
    await processCheck(
      { db, region: "eu-west", maintenanceLookup: () => Promise.resolve(true), slackNotifier },
      makeMonitor(),
      async () => fail,
    );
    expect(recordCheckMock).toHaveBeenCalledWith(db, expect.any(String), { ...fail, slow: false }, "eu-west");
    expect(applyRegionalCheckMock).not.toHaveBeenCalled();
    expect(slackNotifier).not.toHaveBeenCalled();
  });

  it("still mirrors SSL and WHOIS expiry in regional mode", async () => {
    applyRegionalCheckMock.mockResolvedValue(
      transition({ incident: null, incidentKind: null, incidents: [] }),
    );
    const sslExpiresAt = new Date("2027-01-01T00:00:00Z");
    await processCheck({ db, region: "eu-west" }, makeMonitor({ type: "ssl" }), async () => ({
      ok: true,
      responseTimeMs: 5,
      sslExpiresAt,
    }));
    expect(sslExpiryMock).toHaveBeenCalledWith(
      db,
      "11111111-1111-1111-1111-111111111111",
      sslExpiresAt,
    );

    const domainExpiresAt = new Date("2028-01-01T00:00:00Z");
    await processCheck({ db, region: "eu-west" }, makeMonitor({ type: "whois" }), async () => ({
      ok: true,
      responseTimeMs: 5,
      domainExpiresAt,
    }));
    expect(domainExpiryMock).toHaveBeenCalledWith(
      db,
      "11111111-1111-1111-1111-111111111111",
      domainExpiresAt,
    );
  });

  it("returns quietly if the monitor disappeared during the check", async () => {
    applyRegionalCheckMock.mockResolvedValue(null);
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const outcome = await processCheck(
      { db, region: "eu-west", slackNotifier },
      makeMonitor({ slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" }),
      async () => fail,
    );
    expect(outcome.ok).toBe(false);
    expect(slackNotifier).not.toHaveBeenCalled();
  });

  it("keeps the legacy path untouched when region is unset", async () => {
    openIncidentMock.mockResolvedValue("incident-legacy");
    await processCheck({ db }, makeMonitor({ status: "up" }), async () => fail);
    expect(applyRegionalCheckMock).not.toHaveBeenCalled();
    expect(setStateMock).toHaveBeenCalledWith(db, expect.any(String), {
      status: "down",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
    });
    expect(openIncidentMock).toHaveBeenCalledTimes(1);
  });
});
