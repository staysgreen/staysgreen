import net from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Monitor } from "@staysgreen/db";
import { runCheck } from "./check";
import {
  isWhoisNoMatch,
  parseIanaReferral,
  parseWhoisDate,
  parseWhoisExpiry,
  runWhoisCheck,
} from "./checks/whois";

const NOW = new Date("2026-01-01T00:00:00.000Z");

type Handler = (
  query: string,
  socket: net.Socket,
) => string | null | undefined;

function startServer(handler: Handler) {
  const queries: string[] = [];
  const server = net.createServer((socket) => {
    let buffer = "";
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (!buffer.includes("\n")) return;
      const query = buffer.trim();
      buffer = "";
      queries.push(query);
      const response = handler(query, socket);
      if (response != null) socket.end(response);
    });
  });
  return {
    queries,
    start: async () => {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      return (server.address() as net.AddressInfo).port;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("WHOIS expiry parsing", () => {
  it("parses common real-world registry response shapes", () => {
    const verisign = `
   Domain Name: EXAMPLE.COM
   Registry Domain ID: 2336799_DOMAIN_COM-VRSN
   Registrar WHOIS Server: whois.example-registrar.com
   Updated Date: 2025-08-14T04:00:00Z
   Creation Date: 1995-08-14T04:00:00Z
   Registry Expiry Date: 2026-08-14T04:00:00Z
   Domain Status: clientTransferProhibited
`;
    expect(parseWhoisExpiry(verisign)?.toISOString()).toBe("2026-08-14T04:00:00.000Z");

    const nominet = `
    Domain name:
        example.co.uk

    Registrar:
        Example Registrar [Tag = EXAMPLE]

    Relevant dates:
        Registered on: 01-Jan-2000
        Expiry date:  13-Aug-2027
        Last updated: 01-Jan-2026
`;
    expect(parseWhoisExpiry(nominet)?.toISOString()).toBe("2027-08-13T00:00:00.000Z");

    const thickWithBoth = `
Domain Name: EXAMPLE.ORG
Registry Expiry Date: 2027-03-04T05:06:07Z
Registrar Registration Expiration Date: 2027-03-01T00:00:00Z
`;
    // Registry-level expiry wins over registrar's copy.
    expect(parseWhoisExpiry(thickWithBoth)?.toISOString()).toBe("2027-03-04T05:06:07.000Z");

    const registrarOnly = `
Domain Name: example.net
Registrar Registration Expiration Date: 2028-01-02T03:04:05Z
`;
    expect(parseWhoisExpiry(registrarOnly)?.toISOString()).toBe("2028-01-02T03:04:05.000Z");

    const ist = `
Domain: example.ir
expires: 2027-09-10
`;
    expect(parseWhoisExpiry(ist)?.toISOString()).toBe("2027-09-10T00:00:00.000Z");

    const spaceFormat = `
Domain Name: EXAMPLE.CO.UK
Expiration Date: 13-Aug-2027 00:00:00 UTC
`;
    expect(parseWhoisExpiry(spaceFormat)?.toISOString()).toBe("2027-08-13T00:00:00.000Z");

    const japanese = `
[Domain Name] EXAMPLE.JP
[有効期限] 2027/08/31
`;
    expect(parseWhoisExpiry(japanese)?.toISOString()).toBe("2027-08-31T00:00:00.000Z");

    const euro = `
domain: example.de
paid-till: 2027-11-12T13:14:15.000Z
`;
    expect(parseWhoisExpiry(euro)?.toISOString()).toBe("2027-11-12T13:14:15.000Z");
  });

  it("parses a wide variety of date syntaxes", () => {
    expect(parseWhoisDate("2027-01-02")?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(parseWhoisDate("2027-01-02T03:04:05+02:00")?.toISOString()).toBe(
      "2027-01-02T01:04:05.000Z",
    );
    expect(parseWhoisDate("2027-01-02 03:04:05")?.toISOString()).toBe(
      "2027-01-02T03:04:05.000Z",
    );
    expect(parseWhoisDate("2027-01-02T03:04:05.123Z")?.toISOString()).toBe(
      "2027-01-02T03:04:05.123Z",
    );
    expect(parseWhoisDate("2027/01/02")?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(parseWhoisDate("2027.01.02")?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(parseWhoisDate("02-Jan-2027")?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(parseWhoisDate("02 January 2027")?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(parseWhoisDate("Jan 2, 2027")?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(parseWhoisDate("Wednesday, 2 January 2027 04:05:06")?.toISOString()).toBe(
      "2027-01-02T04:05:06.000Z",
    );
    expect(parseWhoisDate("02.01.2027")?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(parseWhoisDate("02/01/2027")?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(parseWhoisDate('"2027-01-02"')?.toISOString()).toBe("2027-01-02T00:00:00.000Z");
  });

  it("rejects unparseable or invalid dates", () => {
    expect(parseWhoisDate("")).toBeNull();
    expect(parseWhoisDate("not a date")).toBeNull();
    expect(parseWhoisDate("2027-02-31")).toBeNull();
    expect(parseWhoisDate("2027-13-01")).toBeNull();
    expect(parseWhoisDate("02-Foo-2027")).toBeNull();
    expect(parseWhoisDate("2027-01-02T25:00:00Z")).toBeNull();
    expect(parseWhoisDate("1800-01-02")).toBeNull();
  });

  it("returns null when no expiry field exists", () => {
    expect(parseWhoisExpiry("Domain Name: EXAMPLE.COM\nRegistrar: Nope\n")).toBeNull();
    expect(parseWhoisExpiry("Domain Name: EXAMPLE.COM\nRegistry Expiry Date: \n")).toBeNull();
  });

  it("detects common no-match responses", () => {
    expect(isWhoisNoMatch('No match for "NOTHERE.COM".')).toBe(true);
    expect(isWhoisNoMatch("No entries found for the selected source(s).")).toBe(true);
    expect(isWhoisNoMatch("NOT FOUND")).toBe(true);
    expect(isWhoisNoMatch("Domain not found.")).toBe(true);
    expect(isWhoisNoMatch("Status: free")).toBe(true);
    expect(isWhoisNoMatch("Status: active")).toBe(false);
    expect(parseWhoisExpiry("Domain Name: EXAMPLE.COM")).toBeNull();
  });

  it("parses IANA referrals and ignores invalid ones", () => {
    expect(parseIanaReferral("% IANA WHOIS server\nrefer: whois.verisign-grs.com\n")).toBe(
      "whois.verisign-grs.com",
    );
    expect(parseIanaReferral("whois: WHOIS.NIC.UK\n")).toBe("whois.nic.uk");
    expect(parseIanaReferral("whois: whois://whois.example.test/\n")).toBe(
      "whois.example.test",
    );
    expect(parseIanaReferral("refer: bad_host!\nwhois: -nope.com\n")).toBeNull();
    expect(parseIanaReferral("no referral here")).toBeNull();
  });
});

describe("runWhoisCheck against a local mock WHOIS server", () => {
  let currentResponse = "";
  let hang = false;
  let responseHandler: ((query: string) => string) | null = null;
  const server = startServer((query) => {
    if (hang) return null;
    return responseHandler ? responseHandler(query) : currentResponse;
  });
  let port = 0;

  beforeAll(async () => {
    port = await server.start();
  });
  afterAll(async () => {
    await server.close();
  });

  function reset() {
    currentResponse = "";
    hang = false;
    responseHandler = null;
    server.queries.length = 0;
  }

  it("reports a valid domain with the parsed expiry date", async () => {
    reset();
    currentResponse = "Registry Expiry Date: 2026-04-01T04:00:00Z\n";
    const outcome = await runWhoisCheck("example.com", 2000, {
      server: "127.0.0.1",
      port,
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.error).toBeNull();
    expect(outcome.message).toBeNull();
    expect(outcome.domainExpiresAt?.toISOString()).toBe("2026-04-01T04:00:00.000Z");
    expect(server.queries).toEqual(["example.com"]);
  });

  it("warns within the reminder window but stays up", async () => {
    reset();
    currentResponse = "Expiry date: 10-Jan-2026\n";
    const outcome = await runWhoisCheck("example.com", 2000, {
      server: "127.0.0.1",
      port,
      reminderDays: 30,
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toBe("domain expires in 9 day(s) on 2026-01-10");
    expect(outcome.domainExpiresAt?.toISOString()).toBe("2026-01-10T00:00:00.000Z");
  });

  it("does not warn outside the reminder window", async () => {
    reset();
    currentResponse = "Expiry date: 10-Feb-2026\n";
    const outcome = await runWhoisCheck("example.com", 2000, {
      server: "127.0.0.1",
      port,
      reminderDays: 30,
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toBeNull();
  });

  it("marks an expired domain down while still returning the expiry date", async () => {
    reset();
    currentResponse = "Registry Expiry Date: 2025-12-01T00:00:00Z\n";
    const outcome = await runWhoisCheck("example.com", 2000, {
      server: "127.0.0.1",
      port,
      reminderDays: 30,
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("domain expired on 2025-12-01");
    expect(outcome.domainExpiresAt?.toISOString()).toBe("2025-12-01T00:00:00.000Z");
  });

  it("fails cleanly for no-match and missing-expiry responses", async () => {
    reset();
    currentResponse = 'No match for "EXAMPLE.COM".\n';
    const noMatch = await runWhoisCheck("example.com", 2000, {
      server: "127.0.0.1",
      port,
      now: NOW,
    });
    expect(noMatch.ok).toBe(false);
    expect(noMatch.error).toBe("domain not found in WHOIS (example.com)");

    reset();
    currentResponse = "Domain Name: EXAMPLE.COM\nRegistrar: Nope\n";
    const noExpiry = await runWhoisCheck("example.com", 2000, {
      server: "127.0.0.1",
      port,
      now: NOW,
    });
    expect(noExpiry.ok).toBe(false);
    expect(noExpiry.error).toBe(
      "could not determine domain expiry date from WHOIS response",
    );
  });

  it("reports timeouts with responseTimeMs null", async () => {
    reset();
    hang = true;
    const outcome = await runWhoisCheck("example.com", 120, {
      server: "127.0.0.1",
      port,
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("timed out after 120ms");
    expect(outcome.responseTimeMs).toBeNull();
  });

  it("reports an empty close as an error", async () => {
    reset();
    // handler returns "" → server ends with no bytes
    currentResponse = "";
    const outcome = await runWhoisCheck("example.com", 1000, {
      server: "127.0.0.1",
      port,
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("closed without a response");
  });

  it("rejects oversized responses", async () => {
    reset();
    currentResponse = "x".repeat(300 * 1024);
    const outcome = await runWhoisCheck("example.com", 2000, {
      server: "127.0.0.1",
      port,
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("exceeds");
  });

  it("reports connection errors", async () => {
    reset();
    const unused = net.createServer();
    await new Promise<void>((resolve) => unused.listen(0, "127.0.0.1", resolve));
    const unusedPort = (unused.address() as net.AddressInfo).port;
    await new Promise<void>((resolve) => unused.close(() => resolve()));
    const outcome = await runWhoisCheck("example.com", 1000, {
      server: "127.0.0.1",
      port: unusedPort,
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/ECONNREFUSED/);
  });

  it("uses the explicit server without an IANA lookup", async () => {
    reset();
    responseHandler = (query) => `Domain Name: ${query}\nExpiry: 2027-01-01\n`;
    const outcome = await runWhoisCheck("example.org", 2000, {
      server: "127.0.0.1",
      port,
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    expect(server.queries).toEqual(["example.org"]);
  });
});

describe("runWhoisCheck IANA referral", () => {
  const iana = startServer((query) =>
    query === "com" ? "refer: 127.0.0.1\n" : "% no referral\n",
  );
  const registrar = startServer(
    (query) => `Domain Name: ${query}\nRegistry Expiry Date: 2027-05-06T07:08:09Z\n`,
  );
  let ianaPort = 0;
  let registrarPort = 0;

  beforeAll(async () => {
    ianaPort = await iana.start();
    registrarPort = await registrar.start();
  });
  afterAll(async () => {
    await iana.close();
    await registrar.close();
  });

  it("discovers the TLD server from IANA and queries the full domain", async () => {
    const outcome = await runWhoisCheck("example.com", 2000, {
      server: null,
      port: registrarPort,
      ianaServer: "127.0.0.1",
      ianaPort,
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.domainExpiresAt?.toISOString()).toBe("2027-05-06T07:08:09.000Z");
    expect(iana.queries).toEqual(["com"]);
    expect(registrar.queries).toEqual(["example.com"]);
  });

  it("fails clearly when IANA has no referral for the TLD", async () => {
    const outcome = await runWhoisCheck("example.unknown", 2000, {
      server: null,
      port: registrarPort,
      ianaServer: "127.0.0.1",
      ianaPort,
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("could not resolve WHOIS server for .unknown from IANA");
  });
});

describe("runCheck whois dispatch", () => {
  function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
    return {
      id: "11111111-1111-1111-1111-111111111111",
      userId: null,
      workspaceId: "44444444-4444-4444-4444-444444444444",
      name: "domain",
      type: "whois",
      target: "example.com",
      port: null,
      intervalSeconds: 3600,
      timeoutSeconds: 5,
      status: "up",
      failureThreshold: 1,
    minFailedRegions: 1,
      consecutiveFailures: 0,
    responseTimeThresholdMs: null,
    responseTimeThresholdConsecutive: 3,
    consecutiveSlow: 0,
      notifyEmail: null,
      slackWebhookUrl: null,
      telegramChatId: null,
      expiryReminderDays: 30,
      ignoreTlsErrors: false,
      sslExpiresAt: null,
      domainExpiresAt: null,
      keyword: null,
      invertKeyword: false,
      httpMethod: null,
      httpHeaders: null,
      httpBody: null,
      httpExpectedStatus: null,
    httpAssertions: null,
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
      whoisServer: "127.0.0.1",
      smtpStartTls: false,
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

  it("forwards explicit server, port and reminder days", async () => {
    const expiry = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const server = startServer(
      () => `Registry Expiry Date: ${expiry}\n`,
    );
    const port = await server.start();
    try {
      const outcome = await runCheck(makeMonitor({ port }));
      expect(outcome.ok).toBe(true);
      expect(outcome.message).toMatch(/domain expires in 1[01] day/);
    } finally {
      await server.close();
    }
  });
});
