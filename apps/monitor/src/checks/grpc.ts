import http2 from "node:http2";
import net from "node:net";
import type { CheckOutcome } from "@staysgreen/db";

/**
 * gRPC health check: unary call to the standard
 * `grpc.health.v1.Health/Check` method and expect status SERVING.
 *
 * Uses Node's built-in HTTP/2 client with manually framed protobuf — no
 * external dependency or native binary. Scope and semantics:
 *
 * - Plaintext h2c by default (`grpcTls: false`); set the monitor's `grpcTls`
 *   to use TLS (https authority). `ignoreTlsErrors` disables certificate
 *   verification for TLS endpoints (self-signed internal certs), matching the
 *   SSL monitor semantics — the handshake still completes and the health
 *   status is evaluated.
 * - `service` (monitor `grpcService`) is sent in the standard
 *   HealthCheckRequest field. Empty/null checks overall server health (the
 *   protocol's empty service name); a specific service name checks that
 *   service's status.
 * - SERVING (enum 1) is up. NOT_SERVING, SERVICE_UNKNOWN, UNKNOWN or a
 *   non-zero gRPC status code fail the check with a descriptive error.
 * - One bounded deadline covers TCP/TLS connect, the HTTP/2 handshake, the
 *   request and the full response. Timeouts report responseTimeMs null like
 *   the other checks.
 */
export interface GrpcCheckOptions {
  tls?: boolean;
  ignoreTlsErrors?: boolean;
  service?: string | null;
}

const HEALTH_PATH = "/grpc.health.v1.Health/Check";
const HEALTH_STATUS_NAMES = ["UNKNOWN", "SERVING", "NOT_SERVING", "SERVICE_UNKNOWN"] as const;

const GRPC_STATUS_NAMES: Record<number, string> = {
  0: "OK",
  1: "CANCELLED",
  2: "UNKNOWN",
  3: "INVALID_ARGUMENT",
  4: "DEADLINE_EXCEEDED",
  5: "NOT_FOUND",
  6: "ALREADY_EXISTS",
  7: "PERMISSION_DENIED",
  8: "RESOURCE_EXHAUSTED",
  9: "FAILED_PRECONDITION",
  10: "ABORTED",
  11: "OUT_OF_RANGE",
  12: "UNIMPLEMENTED",
  13: "INTERNAL",
  14: "UNAVAILABLE",
  15: "DATA_LOSS",
  16: "UNAUTHENTICATED",
};

function encodeVarint(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v > 0) byte |= 0x80;
    bytes.push(byte);
  } while (v > 0);
  return Buffer.from(bytes);
}

function readVarint(buf: Buffer, offset: number): { value: number; next: number } | null {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length && shift <= 28) {
    const byte = buf[pos++]!;
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value: result >>> 0, next: pos };
    shift += 7;
  }
  return null;
}

/** HealthCheckRequest { string service = 1; } — empty service = empty message. */
export function encodeHealthCheckRequest(service: string): Buffer {
  if (!service) return Buffer.alloc(0);
  const bytes = Buffer.from(service, "utf8");
  return Buffer.concat([Buffer.from([0x0a]), encodeVarint(bytes.length), bytes]);
}

/** HealthCheckResponse { ServingStatus status = 1; } — returns the enum value or null. */
export function decodeHealthCheckResponse(payload: Buffer): number | null {
  let offset = 0;
  let status: number | null = null;
  while (offset < payload.length) {
    const tag = readVarint(payload, offset);
    if (!tag) return null;
    offset = tag.next;
    const field = tag.value >>> 3;
    const wireType = tag.value & 7;
    if (wireType === 0) {
      const v = readVarint(payload, offset);
      if (!v) return null;
      offset = v.next;
      if (field === 1) status = v.value;
    } else if (wireType === 2) {
      const len = readVarint(payload, offset);
      if (!len || len.next + len.value > payload.length) return null;
      offset = len.next + len.value;
    } else if (wireType === 1) {
      if (offset + 8 > payload.length) return null;
      offset += 8;
    } else if (wireType === 5) {
      if (offset + 4 > payload.length) return null;
      offset += 4;
    } else {
      return null;
    }
  }
  return status;
}

/** gRPC length-prefixed message frame: 1-byte compressed flag + 4-byte length. */
export function frameGrpcMessage(message: Buffer): Buffer {
  const header = Buffer.alloc(5);
  header[0] = 0;
  header.writeUInt32BE(message.length, 1);
  return Buffer.concat([header, message]);
}

function headerValue(value: http2.IncomingHttpHeaders[string] | undefined): string | undefined {
  if (value == null) return undefined;
  return Array.isArray(value) ? value[0] : String(value);
}

function decodeGrpcMessage(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function grpcStatusLabel(code: number): string {
  const name = GRPC_STATUS_NAMES[code];
  return name ? `${name} (${code})` : `code ${code}`;
}

function formatAuthorityHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

/**
 * TLS connection options for http2.connect; exported for unit tests. For an
 * IP literal SNI is omitted (RFC 6066 forbids IP ServerNames).
 */
export function grpcConnectOptions(
  host: string,
  tls: boolean,
  ignoreTlsErrors: boolean,
): { rejectUnauthorized?: boolean; servername?: string } {
  if (!tls) return {};
  return {
    rejectUnauthorized: !ignoreTlsErrors,
    ...(net.isIP(host) === 0 ? { servername: host } : {}),
  };
}

/** Decode the first gRPC data frame (uncompressed) into its health status enum. */
export function decodeHealthResponseFrame(data: Buffer): { status: number | null; error: string | null } {
  if (data.length === 0) return { status: null, error: "empty gRPC response" };
  if (data.length < 5) return { status: null, error: "truncated gRPC response frame" };
  if (data[0] !== 0) return { status: null, error: "compressed gRPC responses are not supported" };
  const length = data.readUInt32BE(1);
  if (data.length < 5 + length) return { status: null, error: "truncated gRPC response frame" };
  const status = decodeHealthCheckResponse(data.subarray(5, 5 + length));
  if (status === null) return { status: null, error: "invalid gRPC health response payload" };
  return { status, error: null };
}

export async function runGrpcCheck(
  host: string,
  port: number,
  timeoutMs: number,
  options: GrpcCheckOptions = {},
): Promise<CheckOutcome> {
  const started = performance.now();
  const tls = options.tls === true;
  const service = options.service?.trim() ?? "";

  return new Promise((resolve) => {
    let settled = false;
    let session: http2.ClientHttp2Session | null = null;
    let stream: http2.ClientHttp2Stream | null = null;
    let responseHeaders: http2.IncomingHttpHeaders | null = null;
    let trailers: http2.IncomingHttpHeaders | null = null;
    let ended = false;
    const chunks: Buffer[] = [];

    const finish = (outcome: CheckOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        stream?.close();
      } catch {
        // ignore cleanup errors
      }
      try {
        session?.destroy();
      } catch {
        // ignore cleanup errors
      }
      resolve(outcome);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, responseTimeMs: null, error: `timeout after ${timeoutMs}ms` });
    }, timeoutMs);

    const evaluate = () => {
      if (settled) return;
      const responseTimeMs = Math.round(performance.now() - started);
      const headers = responseHeaders ?? {};
      const httpStatus = Number(headerValue(headers[":status"]) ?? 0);
      const rawGrpcStatus =
        headerValue(trailers?.["grpc-status"]) ?? headerValue(headers["grpc-status"]);
      const grpcMessage = decodeGrpcMessage(
        headerValue(trailers?.["grpc-message"]) ?? headerValue(headers["grpc-message"]),
      );

      if (rawGrpcStatus != null && rawGrpcStatus.trim() !== "0") {
        const code = Number(rawGrpcStatus);
        const label = Number.isInteger(code)
          ? grpcStatusLabel(code)
          : `status ${rawGrpcStatus}`;
        finish({
          ok: false,
          responseTimeMs,
          error: `gRPC status ${label}${grpcMessage ? `: ${grpcMessage}` : ""}`,
        });
        return;
      }
      if (httpStatus !== 200) {
        finish({
          ok: false,
          responseTimeMs,
          error: `unexpected HTTP status ${httpStatus || "unknown"} from gRPC endpoint`,
        });
        return;
      }

      const data = Buffer.concat(chunks);
      const decoded = decodeHealthResponseFrame(data);
      if (decoded.error) {
        finish({ ok: false, responseTimeMs, error: decoded.error });
        return;
      }
      const status = decoded.status ?? 0;
      const statusName = HEALTH_STATUS_NAMES[status] ?? `STATUS_${status}`;
      if (status !== 1) {
        finish({
          ok: false,
          responseTimeMs,
          error: `gRPC health status ${statusName}${service ? ` for service "${service}"` : ""}`,
        });
        return;
      }
      finish({
        ok: true,
        responseTimeMs,
        error: null,
        message: service ? `SERVING (${service})` : "SERVING",
      });
    };

    try {
      const origin = `${tls ? "https" : "http"}://${formatAuthorityHost(host)}:${port}`;
      session = http2.connect(origin, grpcConnectOptions(host, tls, options.ignoreTlsErrors === true));
      session.on("error", (err) => {
        finish({
          ok: false,
          responseTimeMs: Math.round(performance.now() - started),
          error: err.message,
        });
      });
      session.on("close", () => {
        if (!settled && !ended) {
          finish({
            ok: false,
            responseTimeMs: Math.round(performance.now() - started),
            error: "connection closed before gRPC response",
          });
        }
      });

      stream = session.request({
        ":method": "POST",
        ":path": HEALTH_PATH,
        "content-type": "application/grpc",
        te: "trailers",
        "user-agent": "staysgreen-grpc-check/1.0",
      });
      stream.on("response", (headers) => {
        responseHeaders = headers;
      });
      stream.on("trailers", (headers) => {
        trailers = headers;
      });
      stream.on("data", (chunk: Buffer) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      stream.on("error", (err) => {
        finish({
          ok: false,
          responseTimeMs: Math.round(performance.now() - started),
          error: err.message,
        });
      });
      stream.on("end", () => {
        ended = true;
        // Let a trailers event emitted after end in the same turn arrive first.
        setImmediate(evaluate);
      });
      stream.end(frameGrpcMessage(encodeHealthCheckRequest(service)));
    } catch (err) {
      finish({
        ok: false,
        responseTimeMs: Math.round(performance.now() - started),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
