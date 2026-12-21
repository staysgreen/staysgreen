import net from "node:net";
import tls from "node:tls";
import { describe, expect, it } from "vitest";
import type { Monitor } from "@staysgreen/db";
import { runCheck } from "./check";
import { advertisesStartTls, runSmtpCheck } from "./checks/smtp";

// Self-signed test certificate for localhost/127.0.0.1 (test fixture only).
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCzP3/C7709Er1M
mUPorGNKX1Y/yrqzm0zIz+lxzvuQRupAvKeDC4hIYsz4SG/eD151WXmAqmkqqtTK
u8cH7r7Bs16FuE90a6ojvtOxMePxMXioLK+I9J0jGe889JGginSXZq1kPBEXXdtp
dUa0p2h5PeMotd4cElCHbaFRepnUXFfHNAVxJRw0F1kmXOX+btO2/dJaf5edy7m1
LeYQoCi0LtekQ66c2xlzeJAp7jM2BVVYZodYqs1sKQJavrQkw4UyoAyLjus1L8d6
oGryB5GJslVkAcT6soP0KxWRFRasgZb84gzRg1Bdeuf9qloPe7BHzbNuzxuxdmjJ
D9xT0Pv/AgMBAAECggEAEY8i4OHDU/xF9v78nApnH53/QPiHGZkZCIL1h2STWCra
P8U7U6cJjq2/DoNqEgLHag99y5DmBHv/pGyIrspAfZEorUjE3868OAw1iKIuhi4m
d7MI7w2nZwzfVsVOjr+BdGNmkO8hbXyQReBrML9FiLr7Sb2nKHDS2rFuoCC2eQr4
QEgLMC10JHwpG0PE4hmswRfXC/MV4ElwyGjwHApt9nZt6PyKGElggTM98iS/z5Ll
/cX0NgqjcTvOWtaIln5DcUx0nN4QHTB28Au1qN4YDl60zua6ANtYUOdXCtVoPPy0
QDh7FohJegcDd68fy84TlErGN7N7hZEJbv+5or3EwQKBgQD6zwo40/B4Fl3tiB0s
7UVhE/RrNOnaBzxHclNHsZhVm5Ljs1k+BfNWz9zc8+H0wGyZVCLeF7PTT7NiRBtL
n5XAJmDRglzzpfgpQa2ceDIduCfLS2f3eKdGfuH5/LRnYl6+TQTVVvbXOlC8iVkZ
z6fpW00KWQ6wSKArtHt4rZLsaQKBgQC29UfOhO+Qa4yJd8YtROXdZH0JNXM3J0Fo
TFr/Jk5nZaH/xHoHIEHY3dYclh6rESl/25f1VhCY+tWpZMI3CKdkaEiQorBAzOvZ
iWQk5xopJz4rxD42egPbMf1YvdSFFfEIV0/EMsxGASvdWbydwos6d9Am1T7GmkKU
fF5z0fg4JwKBgQD0EcbAxn6cXifJn0vFDKEXd3PDYBqyMZhXbsncWtcDeAHZ1A5k
bSYAtQcZfbvFkfwcueO0fRxh5o2Kcvyc+w+fjblqKJKMCFcWzvND8TPT+AHBs//Y
s3EVCSSfQWvNr8zDI/AwLBDKIdWvo3kxxQKB9HdkOoYwxnwYC+qb5U21AQKBgHtv
0RqMpfSSGydEH/i62zsbaSClZy521bJAkcRDW/J2p22gaZQVN1fRk3uF7PsNgSo6
RbPIdTpBQZYf3Mi0lfswQIUUvkV5/EWwZFhhc00ApPlyVWb7u05P09XjfVatDwnJ
no+IljlE4QteV9s4PiccXttUVB46RWFY54DM0ONRAoGASOofPOCthE6nnyWOmMm8
eRDjL0MB82PCxN5vS63TOpRjKp3jp4qMeYBRtr0owbVpTtHnT8Gg/8Dknie5xLX8
5lLBWUpSnTNqORfeSLoX3hDeSqUzF56+pyJ4AiD82jZZNjhpWL7rYslO3YKMRkls
4ZlNtyGxzBHAaTnaSWoW1L0=
-----END PRIVATE KEY-----`;

const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIDJzCCAg+gAwIBAgIUG7dWKcaYs60q2qZHybQBdnkaazkwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIyMTAwNDQzOVoYDzIxMjYx
MTI3MDA0NDM5WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwggEiMA0GCSqGSIb3DQEB
AQUAA4IBDwAwggEKAoIBAQCzP3/C7709Er1MmUPorGNKX1Y/yrqzm0zIz+lxzvuQ
RupAvKeDC4hIYsz4SG/eD151WXmAqmkqqtTKu8cH7r7Bs16FuE90a6ojvtOxMePx
MXioLK+I9J0jGe889JGginSXZq1kPBEXXdtpdUa0p2h5PeMotd4cElCHbaFRepnU
XFfHNAVxJRw0F1kmXOX+btO2/dJaf5edy7m1LeYQoCi0LtekQ66c2xlzeJAp7jM2
BVVYZodYqs1sKQJavrQkw4UyoAyLjus1L8d6oGryB5GJslVkAcT6soP0KxWRFRas
gZb84gzRg1Bdeuf9qloPe7BHzbNuzxuxdmjJD9xT0Pv/AgMBAAGjbzBtMB0GA1Ud
DgQWBBTjdzOm1kA3x/6K7uxwHEFVj8ojfTAfBgNVHSMEGDAWgBTjdzOm1kA3x/6K
7uxwHEFVj8ojfTAPBgNVHRMBAf8EBTADAQH/MBoGA1UdEQQTMBGCCWxvY2FsaG9z
dIcEfwAAATANBgkqhkiG9w0BAQsFAAOCAQEAoU4h2Y5jw1BTcg/rfPyaf0R8P6yU
4Kkl1U/nRzXs9b9KSmRbM19Lkq1tvK9HdP8/i/VfjjfyMonkUAId/lRLQMTfrczk
R7hpcsm/8UF1Xwmo1EK1NWDhyI77sibtCZY9GQZXTAAYgergX6+BdIcnnbPfhliG
0gUlGd2otO/QGHgLEovqyIq/6DX9osYipaZsMCG/qarSt1uRTwLbwoZZtX0v4AGz
uY2xv0bxsxh7n07gw7E8gQonOr5ApJiTmXWU9Dbdcn2QFssdCRCbEQRmAJzkOSqy
15bNeYKc1N3h+lZPAmfKPLQzhi10OL3+sMrcl61XEep4w9/f1y3gtZ7N3g==
-----END CERTIFICATE-----`;

const secureContext = tls.createSecureContext({ key: TEST_KEY, cert: TEST_CERT });

interface MockSmtpConfig {
  greeting?: string | null;
  ehloResponse?: string;
  /** true advertises STARTTLS; false does not. */
  advertiseStartTls?: boolean;
  startTlsReply?: string;
  tlsEhloResponse?: string;
  /** Close the socket immediately after connect (no greeting). */
  closeImmediately?: boolean;
}

async function startMockSmtp(config: MockSmtpConfig = {}) {
  const commands: string[] = [];
  const sockets = new Set<net.Socket | tls.TLSSocket>();
  const server = net.createServer((rawSocket) => {
    sockets.add(rawSocket);
    rawSocket.on("close", () => sockets.delete(rawSocket));
    rawSocket.on("error", () => undefined);
    if (config.closeImmediately) {
      rawSocket.end();
      return;
    }
    if (config.greeting === null) return; // hang for timeout tests
    rawSocket.write(
      config.greeting ?? "220-smtp.test ESMTP\r\n220 ready\r\n",
    );
    let active: net.Socket | tls.TLSSocket = rawSocket;
    let buffer = "";

    const handleLine = (line: string) => {
      commands.push(line);
      if (line.startsWith("EHLO")) {
        const response =
          active === rawSocket
            ? (config.ehloResponse ??
              (config.advertiseStartTls
                ? "250-smtp.test\r\n250-STARTTLS\r\n250 SIZE 1024\r\n"
                : "250-smtp.test\r\n250 SIZE 1024\r\n"))
            : (config.tlsEhloResponse ?? "250-smtp.test\r\n250 SIZE 1024\r\n");
        active.write(response);
      } else if (line === "STARTTLS") {
        active.write(config.startTlsReply ?? "220 2.0.0 Ready to start TLS\r\n");
        if (config.advertiseStartTls && !config.startTlsReply) {
          active.removeListener("data", onData);
          const tlsSocket = new tls.TLSSocket(rawSocket, {
            isServer: true,
            secureContext,
          });
          sockets.add(tlsSocket);
          tlsSocket.on("close", () => sockets.delete(tlsSocket));
          tlsSocket.on("error", () => undefined);
          active = tlsSocket;
          buffer = "";
          tlsSocket.on("data", onData);
        }
      } else if (line === "QUIT") {
        active.end("221 Bye\r\n");
      } else {
        active.write("500 unknown command\r\n");
      }
    };

    const onData = (chunk: Buffer | string) => {
      buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let idx = buffer.indexOf("\n");
      while (idx >= 0) {
        let line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line.length > 0) handleLine(line);
        idx = buffer.indexOf("\n");
      }
    };
    rawSocket.on("data", onData);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    commands,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("SMTP helpers", () => {
  it("detects the STARTTLS capability case-insensitively", () => {
    expect(advertisesStartTls({ code: 250, lines: ["smtp.test", "STARTTLS", "SIZE 1024"] })).toBe(
      true,
    );
    expect(advertisesStartTls({ code: 250, lines: ["smtp.test", "starttls"] })).toBe(true);
    expect(advertisesStartTls({ code: 250, lines: ["smtp.test", "STARTTLSX"] })).toBe(false);
    expect(advertisesStartTls({ code: 250, lines: ["smtp.test", "SIZE 1024"] })).toBe(false);
  });
});

describe("runSmtpCheck", () => {
  it("passes on a 220 greeting and successful EHLO, then sends QUIT", async () => {
    const mock = await startMockSmtp();
    try {
      const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000);
      expect(outcome.ok).toBe(true);
      expect(outcome.error).toBeNull();
      expect(outcome.message).toBeNull();
      expect(outcome.responseTimeMs).toBeGreaterThanOrEqual(0);
      expect(mock.commands[0]).toBe("EHLO staysgreen.local");
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(mock.commands).toContain("QUIT");
    } finally {
      await mock.close();
    }
  });

  it("supports a custom EHLO identity", async () => {
    const mock = await startMockSmtp();
    try {
      const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000, {
        ehloName: "monitor.example.com",
      });
      expect(outcome.ok).toBe(true);
      expect(mock.commands[0]).toBe("EHLO monitor.example.com");
    } finally {
      await mock.close();
    }
  });

  it("fails with a clear error when the greeting is not 220", async () => {
    const mock = await startMockSmtp({ greeting: "554 no SMTP service here\r\n" });
    try {
      const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000);
      expect(outcome.ok).toBe(false);
      expect(outcome.error).toBe("expected 220 greeting, got 554 no SMTP service here");
    } finally {
      await mock.close();
    }
  });

  it("fails with a clear error when EHLO is rejected", async () => {
    const mock = await startMockSmtp({ ehloResponse: "502 command not implemented\r\n" });
    try {
      const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000);
      expect(outcome.ok).toBe(false);
      expect(outcome.error).toBe("EHLO failed: 502 command not implemented");
    } finally {
      await mock.close();
    }
  });

  it("rejects non-SMTP protocol data", async () => {
    const mock = await startMockSmtp({ greeting: "SSH-2.0-OpenSSH_9.0\r\n" });
    try {
      const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000);
      expect(outcome.ok).toBe(false);
      expect(outcome.error).toContain("unexpected SMTP response");
    } finally {
      await mock.close();
    }
  });

  it("fails cleanly when the server closes before the greeting", async () => {
    const mock = await startMockSmtp({ closeImmediately: true });
    try {
      const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000);
      expect(outcome.ok).toBe(false);
      expect(outcome.error).toContain("SMTP connection closed");
    } finally {
      await mock.close();
    }
  });

  it("times out when the server never sends a greeting", async () => {
    const mock = await startMockSmtp({ greeting: null });
    try {
      const outcome = await runSmtpCheck("127.0.0.1", mock.port, 120);
      expect(outcome.ok).toBe(false);
      expect(outcome.error).toBe("timeout after 120ms");
      expect(outcome.responseTimeMs).toBeNull();
    } finally {
      await mock.close();
    }
  });

  it("reports connection refused errors", async () => {
    const unused = net.createServer();
    await new Promise<void>((resolve) => unused.listen(0, "127.0.0.1", resolve));
    const unusedPort = (unused.address() as net.AddressInfo).port;
    await new Promise<void>((resolve) => unused.close(() => resolve()));
    const outcome = await runSmtpCheck("127.0.0.1", unusedPort, 1000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/ECONNREFUSED/);
  });

  describe("STARTTLS", () => {
    it("fails when STARTTLS is requested but not advertised", async () => {
      const mock = await startMockSmtp({ advertiseStartTls: false });
      try {
        const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000, {
          startTls: true,
        });
        expect(outcome.ok).toBe(false);
        expect(outcome.error).toBe("server does not advertise STARTTLS");
      } finally {
        await mock.close();
      }
    });

    it("fails when the server rejects STARTTLS", async () => {
      const mock = await startMockSmtp({
        advertiseStartTls: false,
        ehloResponse: "250-smtp.test\r\n250-STARTTLS\r\n250 SIZE 1024\r\n",
        startTlsReply: "454 TLS not available\r\n",
      });
      try {
        const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000, {
          startTls: true,
        });
        expect(outcome.ok).toBe(false);
        expect(outcome.error).toBe("STARTTLS rejected: 454 TLS not available");
      } finally {
        await mock.close();
      }
    });

    it("rejects a self-signed STARTTLS certificate by default", async () => {
      const mock = await startMockSmtp({ advertiseStartTls: true });
      try {
        const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000, {
          startTls: true,
        });
        expect(outcome.ok).toBe(false);
        expect(outcome.error).toMatch(/self[- ]signed|certificate|unable to verify/i);
      } finally {
        await mock.close();
      }
    });

    it("completes STARTTLS and re-issues EHLO when ignoreTlsErrors is set", async () => {
      const mock = await startMockSmtp({ advertiseStartTls: true });
      try {
        const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000, {
          startTls: true,
          ignoreTlsErrors: true,
        });
        expect(outcome.ok).toBe(true);
        expect(outcome.error).toBeNull();
        expect(outcome.message).toBe("STARTTLS active");
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(mock.commands.filter((c) => c.startsWith("EHLO"))).toHaveLength(2);
        expect(mock.commands).toContain("STARTTLS");
      } finally {
        await mock.close();
      }
    });

    it("fails when EHLO after STARTTLS is rejected", async () => {
      const mock = await startMockSmtp({
        advertiseStartTls: true,
        tlsEhloResponse: "502 still not implemented\r\n",
      });
      try {
        const outcome = await runSmtpCheck("127.0.0.1", mock.port, 2000, {
          startTls: true,
          ignoreTlsErrors: true,
        });
        expect(outcome.ok).toBe(false);
        expect(outcome.error).toBe("EHLO after STARTTLS failed: 502 still not implemented");
      } finally {
        await mock.close();
      }
    });
  });
});

describe("runCheck smtp dispatch", () => {
  function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
    return {
      id: "11111111-1111-1111-1111-111111111111",
      userId: null,
      workspaceId: "44444444-4444-4444-4444-444444444444",
      name: "smtp",
      type: "smtp",
      target: "127.0.0.1",
      port: null,
      intervalSeconds: 60,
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
      expiryReminderDays: null,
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
      whoisServer: null,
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

  it("dispatches smtp monitors with port and STARTTLS options", async () => {
    const mock = await startMockSmtp({ advertiseStartTls: true });
    try {
      const outcome = await runCheck(
        makeMonitor({ port: mock.port, smtpStartTls: true, ignoreTlsErrors: true }),
      );
      expect(outcome.ok).toBe(true);
      expect(outcome.message).toBe("STARTTLS active");
    } finally {
      await mock.close();
    }
  });
});
