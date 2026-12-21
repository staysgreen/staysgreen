import http2 from "node:http2";
import net from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Monitor } from "@staysgreen/db";
import { runCheck } from "./check";
import {
  decodeHealthCheckResponse,
  decodeHealthResponseFrame,
  encodeHealthCheckRequest,
  frameGrpcMessage,
  grpcConnectOptions,
  runGrpcCheck,
} from "./checks/grpc";

type Mode =
  | { kind: "serving"; status?: number }
  | { kind: "timeout" }
  | { kind: "http"; status: number }
  | { kind: "grpc-error"; code: number; message?: string };

let mode: Mode = { kind: "serving" };
let server: http2.Http2Server;
let port = 0;
const received: Array<{ service: string; headers: http2.IncomingHttpHeaders }> = [];

function readVarint(buf: Buffer, offset: number): { value: number; next: number } | null {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++]!;
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { value: result, next: pos };
    shift += 7;
  }
  return null;
}

function decodeRequestService(data: Buffer): string {
  if (data.length < 5) return "";
  const len = data.readUInt32BE(1);
  const payload = data.subarray(5, 5 + len);
  let offset = 0;
  if (payload.length === 0) return "";
  const tag = readVarint(payload, offset);
  if (!tag) return "";
  offset = tag.next;
  const field = tag.value >>> 3;
  const wire = tag.value & 7;
  if (field !== 1 || wire !== 2) return "";
  const l = readVarint(payload, offset);
  if (!l) return "";
  return payload.toString("utf8", l.next, l.next + l.value);
}

function healthResponse(status: number): Buffer {
  // field 1 varint: tag 0x08 + value (all statuses < 128)
  return Buffer.concat([Buffer.from([0x08, status])]);
}

function frame(payload: Buffer): Buffer {
  const header = Buffer.alloc(5);
  header.writeUInt32BE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

beforeAll(async () => {
  server = http2.createServer();
  server.on("stream", (stream: http2.ServerHttp2Stream, headers: http2.IncomingHttpHeaders) => {
    const chunks: Buffer[] = [];
    stream.on("data", (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    stream.on("end", () => {
      const data = Buffer.concat(chunks);
      received.push({ service: decodeRequestService(data), headers });
      if (headers[":path"] !== "/grpc.health.v1.Health/Check" || headers[":method"] !== "POST") {
        stream.respond({ ":status": 404 });
        stream.end();
        return;
      }
      if (mode.kind === "timeout") return;
      if (mode.kind === "http") {
        stream.respond({ ":status": mode.status, "content-type": "text/plain" });
        stream.end("nope");
        return;
      }
      if (mode.kind === "grpc-error") {
        stream.respond({
          ":status": 200,
          "content-type": "application/grpc",
          "grpc-status": String(mode.code),
          ...(mode.message ? { "grpc-message": mode.message } : {}),
        });
        stream.end();
        return;
      }
      stream.respond(
        { ":status": 200, "content-type": "application/grpc" },
        { waitForTrailers: true },
      );
      stream.on("wantTrailers", () => stream.sendTrailers({ "grpc-status": "0" }));
      stream.end(frame(healthResponse(mode.status ?? 1)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mode = { kind: "serving" };
  received.length = 0;
});

describe("gRPC check helpers", () => {
  it("encodes empty and non-empty HealthCheckRequest messages", () => {
    expect(encodeHealthCheckRequest("")).toEqual(Buffer.alloc(0));
    const encoded = encodeHealthCheckRequest("my.Service");
    expect(encoded[0]).toBe(0x0a);
    expect(encoded[1]).toBe("my.Service".length);
    expect(encoded.subarray(2).toString()).toBe("my.Service");
  });

  it("decodes HealthCheckResponse status and skips unknown fields", () => {
    expect(decodeHealthCheckResponse(Buffer.from([0x08, 0x01]))).toBe(1);
    expect(decodeHealthCheckResponse(Buffer.from([0x08, 0x02]))).toBe(2);
    // unknown length-delimited field 2 then field 1
    const withUnknown = Buffer.from([0x12, 0x03, 0x61, 0x62, 0x63, 0x08, 0x03]);
    expect(decodeHealthCheckResponse(withUnknown)).toBe(3);
    expect(decodeHealthCheckResponse(Buffer.from([0x08, 0x80, 0x01]))).toBe(128);
  });

  it("rejects malformed payloads", () => {
    expect(decodeHealthCheckResponse(Buffer.from([0x08]))).toBeNull();
    expect(decodeHealthCheckResponse(Buffer.from([0x0a, 0x05, 0x61]))).toBeNull();
    expect(decodeHealthCheckResponse(Buffer.from([0x0f]))).toBeNull();
    expect(decodeHealthResponseFrame(Buffer.alloc(0)).error).toBe("empty gRPC response");
    expect(decodeHealthResponseFrame(Buffer.from([0, 0, 0])).error).toBe(
      "truncated gRPC response frame",
    );
    expect(decodeHealthResponseFrame(Buffer.from([1, 0, 0, 0, 0])).error).toBe(
      "compressed gRPC responses are not supported",
    );
    const truncated = Buffer.from([0, 0, 0, 0, 5, 1]);
    expect(decodeHealthResponseFrame(truncated).error).toBe("truncated gRPC response frame");
    const invalid = Buffer.concat([Buffer.alloc(5), Buffer.from([0xff])]);
    const result = decodeHealthResponseFrame(invalid);
    expect(result.error).toBe("invalid gRPC health response payload");
    expect(frameGrpcMessage(Buffer.from("hi")).readUInt32BE(1)).toBe(2);
  });

  it("builds TLS options with rejectUnauthorized and skips SNI for IP literals", () => {
    expect(grpcConnectOptions("grpc.example.com", false, false)).toEqual({});
    expect(grpcConnectOptions("grpc.example.com", true, false)).toEqual({
      rejectUnauthorized: true,
      servername: "grpc.example.com",
    });
    expect(grpcConnectOptions("127.0.0.1", true, true)).toEqual({
      rejectUnauthorized: false,
    });
  });
});

describe("runGrpcCheck", () => {
  it("passes when overall health is SERVING and sends the standard request", async () => {
    const outcome = await runGrpcCheck("127.0.0.1", port, 2000);
    expect(outcome.ok).toBe(true);
    expect(outcome.error).toBeNull();
    expect(outcome.message).toBe("SERVING");
    expect(outcome.responseTimeMs).toBeGreaterThanOrEqual(0);
    expect(received).toHaveLength(1);
    expect(received[0]!.service).toBe("");
    expect(received[0]!.headers[":path"]).toBe("/grpc.health.v1.Health/Check");
    expect(received[0]!.headers["content-type"]).toBe("application/grpc");
  });

  it("sends the configured service name and reports it", async () => {
    const outcome = await runGrpcCheck("127.0.0.1", port, 2000, {
      service: "  my.package.Health  ",
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toBe("SERVING (my.package.Health)");
    expect(received[0]!.service).toBe("my.package.Health");
  });

  it("fails with the health status name for NOT_SERVING / SERVICE_UNKNOWN", async () => {
    mode = { kind: "serving", status: 2 };
    const notServing = await runGrpcCheck("127.0.0.1", port, 2000, { service: "api" });
    expect(notServing.ok).toBe(false);
    expect(notServing.error).toContain("gRPC health status NOT_SERVING");
    expect(notServing.error).toContain('service "api"');

    mode = { kind: "serving", status: 3 };
    const unknown = await runGrpcCheck("127.0.0.1", port, 2000);
    expect(unknown.ok).toBe(false);
    expect(unknown.error).toContain("SERVICE_UNKNOWN");

    mode = { kind: "serving", status: 9 };
    const other = await runGrpcCheck("127.0.0.1", port, 2000);
    expect(other.ok).toBe(false);
    expect(other.error).toContain("STATUS_9");
  });

  it("fails on non-zero grpc-status trailers and decodes grpc-message", async () => {
    mode = { kind: "grpc-error", code: 5, message: "service%20unknown" };
    const outcome = await runGrpcCheck("127.0.0.1", port, 2000, { service: "missing" });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("gRPC status NOT_FOUND (5): service unknown");
  });

  it("reports unrecognized grpc-status values", async () => {
    mode = { kind: "grpc-error", code: 99 };
    const outcome = await runGrpcCheck("127.0.0.1", port, 2000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("gRPC status code 99");
  });

  it("fails on non-200 HTTP responses", async () => {
    mode = { kind: "http", status: 500 };
    const outcome = await runGrpcCheck("127.0.0.1", port, 2000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("unexpected HTTP status 500");
  });

  it("times out when the server never responds", async () => {
    mode = { kind: "timeout" };
    const outcome = await runGrpcCheck("127.0.0.1", port, 150);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("timeout after 150ms");
    expect(outcome.responseTimeMs).toBeNull();
  });

  it("reports connection refused errors", async () => {
    const unused = net.createServer();
    await new Promise<void>((resolve) => unused.listen(0, "127.0.0.1", resolve));
    const unusedPort = (unused.address() as net.AddressInfo).port;
    await new Promise<void>((resolve) => unused.close(() => resolve()));
    const outcome = await runGrpcCheck("127.0.0.1", unusedPort, 2000);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/ECONNREFUSED|connect/i);
  });

  it("fails when TLS is requested against a plaintext h2c server", async () => {
    const outcome = await runGrpcCheck("127.0.0.1", port, 600, { tls: true });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBeTruthy();
  });
});

describe("runCheck gRPC dispatch", () => {
  function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
    return {
      id: "11111111-1111-1111-1111-111111111111",
      userId: null,
      workspaceId: "44444444-4444-4444-4444-444444444444",
      name: "grpc",
      type: "grpc",
      target: "127.0.0.1",
      port,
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
      grpcService: "svc",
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

  it("dispatches grpc monitors and requires a port", async () => {
    const ok = await runCheck(makeMonitor());
    expect(ok.ok).toBe(true);
    expect(received[0]!.service).toBe("svc");
    const missingPort = await runCheck(makeMonitor({ port: null }));
    expect(missingPort.ok).toBe(false);
    expect(missingPort.error).toContain("requires a port");
  });
});
