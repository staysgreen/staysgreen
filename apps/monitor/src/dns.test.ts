import { describe, expect, it, vi } from "vitest";
import type { Monitor } from "@staysgreen/db";
import { runCheck } from "./check";
import { DNS_RECORD_TYPES, createDnsResolver, runDnsCheck, type DnsResolveFn } from "./checks/dns";

const { resolverOpts, scripted } = vi.hoisted(() => ({
  resolverOpts: [] as unknown[],
  scripted: {} as Record<string, (hostname: string) => unknown>,
}));

// Replaces the real Resolver class: createDnsResolver's production path is
// exercised against a scripted fake, so no test ever touches real DNS.
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    constructor(opts: unknown) {
      resolverOpts.push(opts);
    }
    resolve4(h: string) { return scripted.A!(h); }
    resolve6(h: string) { return scripted.AAAA!(h); }
    resolveCname(h: string) { return scripted.CNAME!(h); }
    resolveMx(h: string) { return scripted.MX!(h); }
    resolveTxt(h: string) { return scripted.TXT!(h); }
    resolveNs(h: string) { return scripted.NS!(h); }
  },
}));

function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    userId: "22222222-2222-2222-2222-222222222222",
    workspaceId: "44444444-4444-4444-4444-444444444444",
    name: "m",
    type: "dns",
    target: "example.com",
    port: null,
    intervalSeconds: 60,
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
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
    dnsRecordType: "A",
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
    pushToken: null,
    lastPushedAt: null,
    graceSeconds: null,
    cronExpression: null,
    cronTimezone: null,
    maxRunSeconds: null,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastDurationMs: null,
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

/** Fake resolver: scripts the answers per record type; records the queried names. */
function fakeResolver(
  answers: (hostname: string, recordType: string) => Promise<string[]> | string[],
  queries: Array<{ hostname: string; recordType: string }> = [],
): DnsResolveFn {
  return async (hostname, recordType) => {
    queries.push({ hostname, recordType });
    return answers(hostname, recordType);
  };
}

function dnsError(code: string, message = code): NodeJS.ErrnoException {
  return Object.assign(new Error(message), { code });
}

describe("runDnsCheck", () => {
  it("is up without an expected value and reports the answers in the message", async () => {
    const outcome = await runDnsCheck("example.com", "A", 5000, {}, fakeResolver(() => ["93.184.216.34", "93.184.216.35"]));
    expect(outcome.ok).toBe(true);
    expect(outcome.error).toBeNull();
    expect(outcome.message).toBe("A 93.184.216.34, 93.184.216.35");
    expect(outcome.responseTimeMs).toBeGreaterThanOrEqual(0);
  });

  it("passes when the answer exactly matches the expected value", async () => {
    const outcome = await runDnsCheck(
      "example.com",
      "A",
      5000,
      { expectedValue: "93.184.216.34" },
      fakeResolver(() => ["93.184.216.34", "93.184.216.35"]),
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toContain("(matches expected)");
  });

  it("matches case-insensitively for domain-name record types", async () => {
    const outcome = await runDnsCheck(
      "example.com",
      "CNAME",
      5000,
      { expectedValue: "Target.Example.com" },
      fakeResolver(() => ["target.example.com."]),
    );
    expect(outcome.ok).toBe(true);
  });

  it("fails when the answer does not match the expected value", async () => {
    const outcome = await runDnsCheck(
      "example.com",
      "A",
      5000,
      { expectedValue: "1.2.3.4" },
      fakeResolver(() => ["93.184.216.34"]),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain('does not match expected "1.2.3.4"');
    expect(outcome.error).toContain("93.184.216.34");
  });

  it("matches MX/TXT with case-insensitive contains-any semantics", async () => {
    const mx = await runDnsCheck(
      "example.com",
      "MX",
      5000,
      { expectedValue: "MAIL.Example.COM" },
      fakeResolver(() => ["10 Mail.example.com", "20 backup.example.com"]),
    );
    expect(mx.ok).toBe(true);

    const txt = await runDnsCheck(
      "example.com",
      "TXT",
      5000,
      { expectedValue: "v=spf1" },
      fakeResolver(() => ["v=spf1 include:_spf.example.com ~all"]),
    );
    expect(txt.ok).toBe(true);

    const txtMiss = await runDnsCheck(
      "example.com",
      "TXT",
      5000,
      { expectedValue: "v=dmarc1" },
      fakeResolver(() => ["v=spf1 include:_spf.example.com ~all"]),
    );
    expect(txtMiss.ok).toBe(false);
    expect(txtMiss.error).toContain("does not match expected");
  });

  it("requires an exact match (not containment) for A records", async () => {
    const outcome = await runDnsCheck(
      "example.com",
      "A",
      5000,
      { expectedValue: "93.184.216.3" },
      fakeResolver(() => ["93.184.216.34"]),
    );
    expect(outcome.ok).toBe(false);
  });

  it("reports NXDOMAIN (ENOTFOUND) as down", async () => {
    const outcome = await runDnsCheck(
      "missing.example",
      "A",
      5000,
      {},
      fakeResolver(() => Promise.reject(dnsError("ENOTFOUND", "queryA ENOTFOUND missing.example"))),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("domain not found (NXDOMAIN)");
  });

  it("reports NODATA (ENODATA) as down", async () => {
    const outcome = await runDnsCheck(
      "example.com",
      "AAAA",
      5000,
      {},
      fakeResolver(() => Promise.reject(dnsError("ENODATA", "queryAaaa ENODATA example.com"))),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("no AAAA records");
  });

  it("reports a query timeout as down", async () => {
    const outcome = await runDnsCheck(
      "blackhole.example",
      "NS",
      2500,
      {},
      fakeResolver(() => Promise.reject(dnsError("ETIMEDOUT", "queryNs ETIMEDOUT blackhole.example"))),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("NS query timed out after 2500ms");
    expect(outcome.responseTimeMs).toBeGreaterThanOrEqual(0);
  });

  it("reports unexpected resolver errors with the raw message", async () => {
    const outcome = await runDnsCheck(
      "example.com",
      "A",
      5000,
      {},
      fakeResolver(() => Promise.reject(dnsError("ESERVFAIL", "queryA ESERVFAIL example.com"))),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("ESERVFAIL");
  });

  it("fails when the resolver returns an empty answer set", async () => {
    const outcome = await runDnsCheck("example.com", "A", 5000, {}, fakeResolver(() => []));
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("A query returned no records");
  });

  it("queries the monitor target for the requested record type", async () => {
    const queries: Array<{ hostname: string; recordType: string }> = [];
    await runDnsCheck("example.com", "MX", 5000, {}, fakeResolver(() => ["10 mail.example.com"], queries));
    expect(queries).toEqual([{ hostname: "example.com", recordType: "MX" }]);
  });
});

describe("DNS_RECORD_TYPES", () => {
  it("covers the record types the API accepts", () => {
    expect(DNS_RECORD_TYPES).toEqual(["A", "AAAA", "CNAME", "MX", "TXT", "NS"]);
  });
});

describe("createDnsResolver", () => {
  it("applies the timeout/tries to the node Resolver and normalizes answers per record type", async () => {
    scripted.A = () => ["93.184.216.34"];
    scripted.AAAA = () => ["2606:2800:220:1:248:1893:25c8:1946"];
    scripted.CNAME = () => ["target.example.com"];
    scripted.NS = () => ["ns1.example.com"];
    scripted.MX = () => [{ priority: 10, exchange: "mail.example.com" }];
    scripted.TXT = () => [["v=spf1", " include:_spf.example.com"]];

    const resolver = createDnsResolver(4000);

    await expect(resolver("example.com", "A")).resolves.toEqual(["93.184.216.34"]);
    await expect(resolver("example.com", "AAAA")).resolves.toEqual(["2606:2800:220:1:248:1893:25c8:1946"]);
    await expect(resolver("example.com", "CNAME")).resolves.toEqual(["target.example.com"]);
    await expect(resolver("example.com", "NS")).resolves.toEqual(["ns1.example.com"]);
    // MX → "priority exchange", TXT → chunks joined
    await expect(resolver("example.com", "MX")).resolves.toEqual(["10 mail.example.com"]);
    await expect(resolver("example.com", "TXT")).resolves.toEqual(["v=spf1 include:_spf.example.com"]);
    // the Resolver is built per query with the monitor's timeout and one retry
    expect(resolverOpts[0]).toEqual({ timeout: 4000, tries: 2 });
  });
});

describe("runCheck dns dispatch", () => {
  it("dispatches dns monitors with record type and expected value", async () => {
    const queries: Array<{ hostname: string; recordType: string }> = [];
    const outcome = await runCheck(
      makeMonitor({ dnsRecordType: "A", dnsExpectedValue: "93.184.216.34" }),
      undefined,
      undefined,
      fakeResolver(() => ["93.184.216.34"], queries),
    );
    expect(queries).toEqual([{ hostname: "example.com", recordType: "A" }]);
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toContain("(matches expected)");
  });

  it("propagates the assertion miss as a failed check", async () => {
    const outcome = await runCheck(
      makeMonitor({ dnsRecordType: "TXT", dnsExpectedValue: "v=spf1" }),
      undefined,
      undefined,
      fakeResolver(() => ["v=dmarc1 reject"]),
    );
    expect(outcome.ok).toBe(false);
  });

  it("reports a failing check instead of throwing when dnsRecordType is missing", async () => {
    const outcome = await runCheck(
      makeMonitor({ dnsRecordType: null }),
      undefined,
      undefined,
      fakeResolver(() => ["93.184.216.34"]),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("dns monitor requires a record type");
  });
});
