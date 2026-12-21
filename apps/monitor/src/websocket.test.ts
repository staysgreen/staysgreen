import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Monitor } from "@staysgreen/db";
import { runCheck } from "./check";
import {
  buildCloseFrame,
  runWebsocketCheck,
  websocketAcceptValue,
  websocketRequestOptions,
} from "./checks/websocket";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

type Mode = "ok" | "never" | "bad-accept" | "bad-upgrade" | "http-500";

let mode: Mode = "ok";
let server: http.Server;
let port = 0;
const sockets = new Set<net.Socket>();
const captured: Array<{
  url: string;
  headers: http.IncomingHttpHeaders;
}> = [];
const clientFrames: Buffer[] = [];

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("not an upgrade");
  });
  server.on("clientError", (_err, socket) => socket.destroy());
  server.on("upgrade", (req, rawSocket) => {
    const socket = rawSocket as net.Socket;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    captured.push({ url: req.url ?? "", headers: req.headers });
    if (mode === "never") return;
    if (mode === "http-500") {
      socket.write(
        "HTTP/1.1 500 Internal Server Error\r\nContent-Type: text/plain\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
      );
      socket.end();
      return;
    }
    const key = String(req.headers["sec-websocket-key"] ?? "");
    const accept = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");
    const upgrade = mode === "bad-upgrade" ? "h2c" : "websocket";
    const acceptHeader = mode === "bad-accept" ? "wrong-accept" : accept;
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: ${upgrade}\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptHeader}\r\n\r\n`,
    );
    socket.on("data", (chunk) => {
      clientFrames.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      socket.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as net.AddressInfo).port;
});

afterEach(() => {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mode = "ok";
  captured.length = 0;
  clientFrames.length = 0;
});

describe("WebSocket check helpers", () => {
  it("computes the RFC 6455 accept value", () => {
    expect(websocketAcceptValue("dGhlIHNhbXBsZSBub25jZQ==")).toBe(
      "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
    );
  });

  it("builds ws/wss request options, preserving custom headers but not reserved ones", () => {
    const ws = websocketRequestOptions("ws://example.com:8080/socket?x=1", false, "KEY", {
      "X-Api-Key": "secret",
      Connection: "close",
      Upgrade: "h2c",
      "Sec-WebSocket-Version": "99",
      "Sec-WebSocket-Key": "override",
    });
    expect(ws?.secure).toBe(false);
    expect(ws?.options).toMatchObject({
      hostname: "example.com",
      port: 8080,
      path: "/socket?x=1",
      method: "GET",
    });
    const headers = ws?.options.headers as Record<string, string>;
    expect(headers["X-Api-Key"]).toBe("secret");
    expect(headers.Connection).toBe("Upgrade");
    expect(headers.Upgrade).toBe("websocket");
    expect(headers["Sec-WebSocket-Version"]).toBe("13");
    expect(headers["Sec-WebSocket-Key"]).toBe("KEY");

    const wss = websocketRequestOptions("wss://secure.example.com", true, "K");
    expect(wss?.secure).toBe(true);
    expect(wss?.options).toMatchObject({
      port: 443,
      path: "/",
      rejectUnauthorized: false,
      servername: "secure.example.com",
    });

    expect(websocketRequestOptions("wss://127.0.0.1:8443", false, "K")?.options).toMatchObject({
      port: 8443,
      rejectUnauthorized: true,
    });
    expect(
      (websocketRequestOptions("wss://127.0.0.1:8443", false, "K")?.options as { servername?: string })
        .servername,
    ).toBeUndefined();
    expect(websocketRequestOptions("http://example.com", false, "K")).toBeNull();
    expect(websocketRequestOptions("not a url", false, "K")).toBeNull();
  });

  it("builds a masked client Close frame", () => {
    const frame = buildCloseFrame(1000);
    expect(frame.length).toBe(8);
    expect(frame[0]).toBe(0x88); // FIN + close opcode
    expect(frame[1]).toBe(0x82); // masked + 2-byte payload
  });
});

describe("runWebsocketCheck", () => {
  it("passes on a real opening handshake and closes cleanly with a Close frame", async () => {
    const outcome = await runWebsocketCheck(
      `ws://127.0.0.1:${port}/socket?token=abc`,
      2000,
      { headers: { "X-Api-Key": "custom-value" } },
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.error).toBeNull();
    expect(outcome.responseTimeMs).toBeGreaterThanOrEqual(0);
    expect(captured).toHaveLength(1);
    expect(captured[0]!.url).toBe("/socket?token=abc");
    expect(captured[0]!.headers["x-api-key"]).toBe("custom-value");
    expect(captured[0]!.headers.upgrade).toBe("websocket");
    expect(captured[0]!.headers["sec-websocket-version"]).toBe("13");
    expect(String(captured[0]!.headers["sec-websocket-key"]).length).toBeGreaterThan(10);
    // Wait briefly for the close frame to reach the server.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(clientFrames.some((frame) => frame[0] === 0x88)).toBe(true);
  });

  it("fails when the Sec-WebSocket-Accept digest is wrong", async () => {
    mode = "bad-accept";
    const outcome = await runWebsocketCheck(`ws://127.0.0.1:${port}`, 2000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("invalid Sec-WebSocket-Accept header");
  });

  it("fails on an unexpected Upgrade header", async () => {
    mode = "bad-upgrade";
    const outcome = await runWebsocketCheck(`ws://127.0.0.1:${port}`, 2000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain('unexpected Upgrade header "h2c"');
  });

  it("fails on non-101 HTTP responses", async () => {
    mode = "http-500";
    const outcome = await runWebsocketCheck(`ws://127.0.0.1:${port}`, 2000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("expected 101 Switching Protocols, got 500");
  });

  it("times out when the server never completes the upgrade", async () => {
    mode = "never";
    const outcome = await runWebsocketCheck(`ws://127.0.0.1:${port}`, 150);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("timeout after 150ms");
    expect(outcome.responseTimeMs).toBeNull();
  });

  it("rejects non-ws URL schemes defensively without I/O", async () => {
    const outcome = await runWebsocketCheck(`http://127.0.0.1:${port}`, 2000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("websocket monitor requires a ws:// or wss:// URL");
    expect(captured).toHaveLength(0);
  });

  it("reports TLS handshake failures for wss:// against a plaintext server", async () => {
    const outcome = await runWebsocketCheck(`wss://127.0.0.1:${port}/`, 700, {
      ignoreTlsErrors: true,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBeTruthy();
  });

  it("reports connection refused errors", async () => {
    const unused = net.createServer();
    await new Promise<void>((resolve) => unused.listen(0, "127.0.0.1", resolve));
    const unusedPort = (unused.address() as net.AddressInfo).port;
    await new Promise<void>((resolve) => unused.close(() => resolve()));
    const outcome = await runWebsocketCheck(`ws://127.0.0.1:${unusedPort}/`, 2000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/ECONNREFUSED/);
  });
});

describe("runCheck websocket dispatch", () => {
  function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
    return {
      id: "11111111-1111-1111-1111-111111111111",
      userId: null,
      workspaceId: "44444444-4444-4444-4444-444444444444",
      name: "ws",
      type: "websocket",
      target: `ws://127.0.0.1:${port}/live`,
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
      httpHeaders: { "X-Check": "dispatch" },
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

  it("forwards custom headers through runCheck", async () => {
    const outcome = await runCheck(makeMonitor());
    expect(outcome.ok).toBe(true);
    expect(captured[0]!.headers["x-check"]).toBe("dispatch");
  });
});
