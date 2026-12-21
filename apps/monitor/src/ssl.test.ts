import { EventEmitter } from "node:events";
import type tls from "node:tls";
import { describe, expect, it } from "vitest";
import type { Monitor } from "@staysgreen/db";
import { runCheck } from "./check";
import { certExpiryDate, runSslCheck } from "./checks/ssl";

function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    userId: "22222222-2222-2222-2222-222222222222",
    workspaceId: "44444444-4444-4444-4444-444444444444",
    name: "m",
    type: "ssl",
    target: "example.com",
    port: null,
    intervalSeconds: 3600,
    timeoutSeconds: 5,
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
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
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

const DAY_MS = 86_400_000;

/** Fake TLSSocket: an EventEmitter with the two members the check touches. */
class FakeTlsSocket extends EventEmitter {
  cert: tls.PeerCertificate | Record<string, unknown>;
  constructor(cert: tls.PeerCertificate | Record<string, unknown> = {}) {
    super();
    this.cert = cert;
  }
  getPeerCertificate(): tls.PeerCertificate {
    return this.cert as tls.PeerCertificate;
  }
  destroy(): void {}
}

function certExpiringIn(days: number): tls.PeerCertificate {
  const validTo = new Date(Date.now() + days * DAY_MS).toUTCString();
  return { valid_to: validTo, subject: { CN: "example.com" } } as tls.PeerCertificate;
}

/** Injected tls.connect: records the options and emits secureConnect on the scripted socket. */
function fakeConnect(socket: FakeTlsSocket, opts: tls.ConnectionOptions[] = []) {
  return (options: tls.ConnectionOptions): tls.TLSSocket => {
    opts.push(options);
    setImmediate(() => socket.emit("secureConnect"));
    return socket as unknown as tls.TLSSocket;
  };
}

describe("runSslCheck", () => {
  it("passes for a certificate expiring far in the future", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(90));
    const outcome = await runSslCheck("example.com", 443, 5000, {}, fakeConnect(socket));
    expect(outcome.ok).toBe(true);
    expect(outcome.error).toBeNull();
    expect(outcome.message).toBeNull();
    expect(outcome.sslExpiresAt).toBeInstanceOf(Date);
    expect(outcome.responseTimeMs).toBeGreaterThanOrEqual(0);
  });

  it("warns via message when the cert expires within the reminder window", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(5));
    const outcome = await runSslCheck("example.com", 443, 5000, { reminderDays: 30 }, fakeConnect(socket));
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toContain("certificate expires in 5 day(s)");
    expect(outcome.sslExpiresAt).toBeInstanceOf(Date);
  });

  it("does not warn outside the reminder window", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(40));
    const outcome = await runSslCheck("example.com", 443, 5000, { reminderDays: 30 }, fakeConnect(socket));
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toBeNull();
  });

  it("fails when the certificate is already expired", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(-3));
    const outcome = await runSslCheck("example.com", 443, 5000, { ignoreTlsErrors: true }, fakeConnect(socket));
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("certificate expired on");
    expect(outcome.sslExpiresAt).toBeInstanceOf(Date);
    expect(outcome.sslExpiresAt!.getTime()).toBeLessThan(Date.now());
  });

  it("reports handshake errors (self-signed by default) as down", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(90));
    const outcome = await runSslCheck("internal.lan", 443, 5000, {}, (opts) => {
      // rejectUnauthorized: true by default → Node rejects self-signed certs via 'error'
      expect(opts.rejectUnauthorized).toBe(true);
      setImmediate(() => socket.emit("error", new Error("self-signed certificate")));
      return socket as unknown as tls.TLSSocket;
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("self-signed certificate");
  });

  it("passes ignoreTlsErrors as rejectUnauthorized: false", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(90));
    const recorded: tls.ConnectionOptions[] = [];
    const outcome = await runSslCheck(
      "internal.lan",
      443,
      5000,
      { ignoreTlsErrors: true },
      fakeConnect(socket, recorded),
    );
    expect(recorded[0]?.rejectUnauthorized).toBe(false);
    expect(outcome.ok).toBe(true);
  });

  it("reports connection errors as down", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(90));
    const outcome = await runSslCheck("down.example", 443, 5000, {}, (opts) => {
      setImmediate(() =>
        socket.emit("error", Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })),
      );
      void opts;
      return socket as unknown as tls.TLSSocket;
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("ECONNREFUSED");
  });

  it("fails on timeout", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(90));
    const outcome = await runSslCheck("blackhole.example", 443, 2500, {}, (opts) => {
      setImmediate(() => socket.emit("timeout"));
      void opts;
      return socket as unknown as tls.TLSSocket;
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("timeout after 2500ms");
    expect(outcome.responseTimeMs).toBeNull();
  });

  it("fails when no certificate is presented", async () => {
    const socket = new FakeTlsSocket({});
    const outcome = await runSslCheck("example.com", 443, 5000, {}, fakeConnect(socket));
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("no certificate presented");
  });

  it("uses SNI servername and the requested port", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(90));
    const recorded: tls.ConnectionOptions[] = [];
    await runSslCheck("example.com", 8443, 5000, {}, fakeConnect(socket, recorded));
    expect(recorded[0]).toMatchObject({ host: "example.com", port: 8443, servername: "example.com" });
  });
});

describe("certExpiryDate", () => {
  it("parses valid_to", () => {
    const cert = { valid_to: "Dec 14 23:59:59 2026 GMT" } as tls.PeerCertificate;
    const parsed = certExpiryDate(cert);
    expect(parsed?.getUTCFullYear()).toBe(2026);
    expect(parsed?.getUTCMonth()).toBe(11);
    expect(parsed?.getUTCDate()).toBe(14);
  });

  it("returns null for an empty certificate object", () => {
    expect(certExpiryDate({})).toBeNull();
  });
});

describe("runCheck ssl dispatch", () => {
  it("defaults to port 443 and forwards reminder/ignore options", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(10));
    const recorded: tls.ConnectionOptions[] = [];
    const outcome = await runCheck(
      makeMonitor({ expiryReminderDays: 30, ignoreTlsErrors: true }),
      undefined,
      fakeConnect(socket, recorded) as Parameters<typeof runSslCheck>[4],
    );
    expect(recorded[0]).toMatchObject({ host: "example.com", port: 443, servername: "example.com" });
    expect(recorded[0]?.rejectUnauthorized).toBe(false);
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toContain("10 day(s)");
  });

  it("uses the monitor port when set", async () => {
    const socket = new FakeTlsSocket(certExpiringIn(90));
    const recorded: tls.ConnectionOptions[] = [];
    await runCheck(
      makeMonitor({ port: 8443 }),
      undefined,
      fakeConnect(socket, recorded) as Parameters<typeof runSslCheck>[4],
    );
    expect(recorded[0]?.port).toBe(8443);
  });
});
