import { createServer, type Server } from "node:http";
import { createServer as createTcpServer, type Server as TcpServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "./check";
import { runHttpCheck } from "./checks/http";
import { runTcpCheck } from "./checks/tcp";
import { runPingCheck } from "./checks/ping";
import type { Monitor } from "@staysgreen/db";

function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    userId: "22222222-2222-2222-2222-222222222222",
    workspaceId: "44444444-4444-4444-4444-444444444444",
    name: "m",
    type: "http",
    target: `http://127.0.0.1:${HTTP_PORT}/ok`,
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
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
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
    snoozedUntil: null,
    snoozedAt: null,
    snoozedBy: null,
    snoozeReason: null,
    alertReminderMinutes: null,
    maxReminders: 3,
    escalationChannelId: null,
    domainExpiresAt: null,
    grpcService: null,
    grpcTls: false,
    whoisServer: null,
    smtpStartTls: false,
    lastCheckedAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

const HTTP_PORT = 39001;
const TCP_PORT = 39002;

let httpServer: Server;
let tcpServer: TcpServer;
// request captured by the /echo route (same process, for request-building assertions)
let lastEcho: { method: string; headers: Record<string, string | string[] | undefined>; body: string } | null = null;

beforeAll(async () => {
  httpServer = createServer((req, res) => {
    if (req.url === "/ok") {
      res.writeHead(200);
      res.end("fine");
    } else if (req.url === "/error") {
      res.writeHead(500);
      res.end("boom");
    } else if (req.url === "/json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"status":"ok"}');
    } else if (req.url === "/assertions-json") {
      res.writeHead(200, { "content-type": "application/json", "x-version": "2" });
      res.end('{"status":"ok","count":3}');
    } else if (req.url === "/redirect-assertions") {
      res.writeHead(302, { location: `/assertions-json` });
      res.end();
    } else if (req.url === "/binary") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(Buffer.from([0x00, 0x01, 0x02]));
    } else if (req.url === "/redirect") {
      // 302 → /ok: the final status (200) is what gets asserted
      res.writeHead(302, { location: `/ok` });
      res.end();
    } else if (req.url === "/redirect-to-error") {
      // 302 → 500: redirect followed, final status asserted
      res.writeHead(302, { location: `/error` });
      res.end();
    } else if (req.url === "/echo") {
      // captures the request for request-building assertions (same process)
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        lastEcho = {
          method: req.method ?? "",
          headers: req.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        };
        res.writeHead(200);
        res.end("echoed");
      });
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => httpServer.listen(HTTP_PORT, "127.0.0.1", resolve));

  tcpServer = createTcpServer((socket) => {
    socket.end();
  });
  await new Promise<void>((resolve) => tcpServer.listen(TCP_PORT, "127.0.0.1", resolve));
});

afterAll(async () => {
  httpServer.close();
  tcpServer.close();
});

describe("runHttpCheck", () => {
  it("passes on 2xx", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/ok`, 3000);
    expect(outcome.ok).toBe(true);
    expect(outcome.responseTimeMs).toBeGreaterThanOrEqual(0);
    expect(outcome.error).toBeNull();
  });

  it("fails on 5xx with the default 2xx expectation", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/error`, 3000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("expected 2xx, got 500");
  });

  it("fails on connection refused", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:1/nope`, 3000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBeTruthy();
  });

  it("honors an explicit expected-status spec", async () => {
    // 500 is up when the spec allows it
    const allows5xx = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/error`, 3000, {
      expectedStatus: "5xx",
    });
    expect(allows5xx.ok).toBe(true);

    // 200 is down when the spec only allows 404
    const only404 = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/ok`, 3000, {
      expectedStatus: "404",
    });
    expect(only404.ok).toBe(false);
    expect(only404.error).toBe("expected 404, got 200");

    // ranges and comma mixes
    const range = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/error`, 3000, {
      expectedStatus: "200-299,500-599",
    });
    expect(range.ok).toBe(true);
  });

  it("rejects an invalid expected-status spec without making a request", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/ok`, 3000, {
      expectedStatus: "2xx-3xx",
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain('invalid expected status token "2xx-3xx"');
  });

  it("asserts the FINAL status of a redirect chain (redirects are followed)", async () => {
    const good = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/redirect`, 3000);
    expect(good.ok).toBe(true);

    const bad = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/redirect-to-error`, 3000);
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe("expected 2xx, got 500");
  });

  it("sends the configured method, headers and body", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/echo`, 3000, {
      method: "POST",
      headers: { "X-Custom-Header": "custom-value" },
      body: '{"hello":"world"}',
    });
    expect(outcome.ok).toBe(true);
    const echoed = lastEcho!;
    expect(echoed.method).toBe("POST");
    expect(echoed.headers["x-custom-header"]).toBe("custom-value");
    expect(echoed.body).toBe('{"hello":"world"}');
  });

  it("defaults the content-type to application/json for JSON-looking bodies", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/echo`, 3000, {
      method: "PUT",
      body: '{"a":1}',
    });
    expect(outcome.ok).toBe(true);
    const echoed = lastEcho!;
    expect(echoed.headers["content-type"]).toBe("application/json");
  });

  it("defaults the content-type to text/plain for non-JSON bodies", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/echo`, 3000, {
      method: "POST",
      body: "plain text body",
    });
    expect(outcome.ok).toBe(true);
    const echoed = lastEcho!;
    expect(echoed.headers["content-type"]).toContain("text/plain");
  });

  it("keeps an explicitly set content-type (case-insensitive) as-is", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/echo`, 3000, {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: '{"a":1}', // would default to json without the explicit header
    });
    expect(outcome.ok).toBe(true);
    const echoed = lastEcho!;
    expect(echoed.headers["content-type"]).toBe("text/csv");
  });

  it("never sends a body with GET/HEAD (fetch spec) and still succeeds", async () => {
    for (const method of ["GET", "HEAD"]) {
      const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/echo`, 3000, {
        method,
        body: "this body must be dropped",
      });
      expect(outcome.ok, `${method} should succeed`).toBe(true);
      const echoed = lastEcho!;
      expect(echoed.method).toBe(method);
      expect(echoed.body).toBe("");
    }
  });

  it("passes when the keyword is found in the body", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/ok`, 3000, {
      keyword: { keyword: "fine", invert: false },
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.error).toBeNull();
  });

  it("fails with a descriptive reason when the keyword is missing", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/ok`, 3000, {
      keyword: { keyword: "maintenance", invert: false },
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe('keyword "maintenance" not found in response body');
  });

  it("matching is case-sensitive", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/ok`, 3000, {
      keyword: { keyword: "Fine", invert: false },
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe('keyword "Fine" not found in response body');
  });

  it("passes an inverted match when the keyword is absent", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/ok`, 3000, {
      keyword: { keyword: "maintenance", invert: true },
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.error).toBeNull();
  });

  it("fails an inverted match when the keyword is present", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/ok`, 3000, {
      keyword: { keyword: "fine", invert: true },
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe(
      'keyword "fine" found in response body but invert match is enabled',
    );
  });

  it("searches JSON bodies (text-ish content-type)", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/json`, 3000, {
      keyword: { keyword: '"status":"ok"', invert: false },
    });
    expect(outcome.ok).toBe(true);
  });

  it("evaluates structured response assertions after the status assertion", async () => {
    const good = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/assertions-json`, 3000, {
      assertions: [
        { type: "header", name: "X-Version", operator: "equals", value: "2" },
        { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
        { type: "json_path", path: "$.count", operator: "equals", value: 3 },
        { type: "body_regex", pattern: '"count":\\d+' },
        { type: "body_size", minBytes: 10, maxBytes: 100 },
      ],
    });
    expect(good.ok).toBe(true);
    expect(good.error).toBeNull();

    const bad = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/assertions-json`, 3000, {
      assertions: [
        { type: "json_path", path: "$.status", operator: "equals", value: "down" },
      ],
    });
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe(
      'assertion 1 (json_path $.status): expected value "down", got "ok"',
    );
  });

  it("runs the keyword assertion before structured assertions and shares the body", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/assertions-json`, 3000, {
      keyword: { keyword: "\"status\":\"ok\"", invert: false },
      assertions: [{ type: "json_path", path: "$.count", operator: "equals", value: 99 }],
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("assertion 1 (json_path $.count)");

    const keywordFails = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/assertions-json`, 3000, {
      keyword: { keyword: "missing", invert: false },
      assertions: [{ type: "json_path", path: "$.missing", operator: "exists" }],
    });
    expect(keywordFails.error).toBe('keyword "missing" not found in response body');
  });

  it("fails on the status assertion before evaluating structured assertions", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/error`, 3000, {
      assertions: [{ type: "json_path", path: "$.never", operator: "exists" }],
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("expected 2xx, got 500");
  });

  it("applies structured assertions to the final response after redirects", async () => {
    const good = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/redirect-assertions`, 3000, {
      assertions: [{ type: "json_path", path: "$.status", operator: "equals", value: "ok" }],
    });
    expect(good.ok).toBe(true);

    const bad = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/redirect-assertions`, 3000, {
      assertions: [{ type: "json_path", path: "$.status", operator: "equals", value: "down" }],
    });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("assertion 1 (json_path $.status)");
  });

  it("supports body_size assertions on binary responses without text decoding", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/binary`, 3000, {
      assertions: [{ type: "body_size", minBytes: 3, maxBytes: 3 }],
    });
    expect(outcome.ok).toBe(true);
  });

  it("fails with a clear reason on binary content-types", async () => {
    const outcome = await runHttpCheck(`http://127.0.0.1:${HTTP_PORT}/binary`, 3000, {
      keyword: { keyword: "anything", invert: false },
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe(
      'keyword check requires a text response, got content-type "application/octet-stream"',
    );
  });
});

describe("runTcpCheck", () => {
  it("succeeds when the port is open", async () => {
    const outcome = await runTcpCheck("127.0.0.1", TCP_PORT, 3000);
    expect(outcome.ok).toBe(true);
    expect(outcome.responseTimeMs).not.toBeNull();
  });

  it("fails when the port is closed", async () => {
    const outcome = await runTcpCheck("127.0.0.1", 39099, 3000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBeTruthy();
  });

  it("fails on timeout for a filtered host", async () => {
    const outcome = await runTcpCheck("10.255.255.1", 81, 300);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("timeout");
  }, 10_000);
});

describe("runCheck dispatch", () => {
  it("dispatches http monitors to the http check", async () => {
    const outcome = await runCheck(makeMonitor({ type: "http" }));
    expect(outcome.ok).toBe(true);
  });

  it("passes the monitor keyword to the http check", async () => {
    const outcome = await runCheck(makeMonitor({ type: "http", keyword: "fine" }));
    expect(outcome.ok).toBe(true);
    const miss = await runCheck(makeMonitor({ type: "http", keyword: "Fine" }));
    expect(miss.ok).toBe(false);
    expect(miss.error).toContain('keyword "Fine"');
  });

  it("passes invert_keyword to the http check", async () => {
    const outcome = await runCheck(
      makeMonitor({ type: "http", keyword: "fine", invertKeyword: true }),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("invert match");
  });

  it("routes the advanced http options through runCheck", async () => {
    const outcome = await runCheck(
      makeMonitor({
        type: "http",
        target: `http://127.0.0.1:${HTTP_PORT}/echo`,
        httpMethod: "POST",
        httpHeaders: { "X-Advanced": "yes" },
        httpBody: '{"advanced":true}',
        httpExpectedStatus: "2xx,4xx",
      }),
    );
    expect(outcome.ok).toBe(true);
    const echoed = lastEcho!;
    expect(echoed.method).toBe("POST");
    expect(echoed.headers["x-advanced"]).toBe("yes");
    expect(echoed.body).toBe('{"advanced":true}');
  });

  it("routes monitor httpAssertions through runCheck", async () => {
    const outcome = await runCheck(
      makeMonitor({
        type: "http",
        target: `http://127.0.0.1:${HTTP_PORT}/assertions-json`,
        httpAssertions: [
          { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
        ],
      }),
    );
    expect(outcome.ok).toBe(true);

    const miss = await runCheck(
      makeMonitor({
        type: "http",
        target: `http://127.0.0.1:${HTTP_PORT}/assertions-json`,
        httpAssertions: [
          { type: "json_path", path: "$.status", operator: "equals", value: "down" },
        ],
      }),
    );
    expect(miss.ok).toBe(false);
    expect(miss.error).toContain('expected value "down", got "ok"');
  });

  it("status mismatch fails before the keyword is evaluated", async () => {
    const outcome = await runCheck(
      makeMonitor({ type: "http", target: `http://127.0.0.1:${HTTP_PORT}/error`, keyword: "boom" }),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("expected 2xx, got 500");
  });

  it("dispatches tcp monitors with their port", async () => {
    const outcome = await runCheck(makeMonitor({ type: "tcp", target: "127.0.0.1", port: TCP_PORT }));
    expect(outcome.ok).toBe(true);
  });

  it("fails tcp monitors without a port before any I/O", async () => {
    const outcome = await runCheck(makeMonitor({ type: "tcp", target: "127.0.0.1", port: null }));
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("requires a port");
    expect(outcome.responseTimeMs).toBeNull();
  });

  it("dispatches ping monitors with an injected runner", async () => {
    const outcome = await runCheck(
      makeMonitor({ type: "ping", target: "127.0.0.1" }),
      async () => "PING 127.0.0.1: time=3.5 ms",
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.responseTimeMs).toBe(4);
  });
});

describe("runPingCheck", () => {  it("parses response time from ping output", async () => {
    const outcome = await runPingCheck("127.0.0.1", 2000, async (_cmd, _args) =>
      ["PING 127.0.0.1:", "64 bytes from 127.0.0.1: seq=0 ttl=64 time=1.234 ms", ""].join("\n"),
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.responseTimeMs).toBe(1);
  });

  it("fails when the runner errors", async () => {
    const outcome = await runPingCheck("203.0.113.99", 1000, async () => {
      throw new Error("ping failed");
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("ping failed");
  });
});
