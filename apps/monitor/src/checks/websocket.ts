import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { CheckOutcome } from "@staysgreen/db";

/**
 * WebSocket check: performs a real RFC 6455 opening handshake against a
 * ws:// or wss:// URL and treats a valid 101 Switching Protocols response as
 * up, then sends a masked Close frame (1000 Normal Closure) and closes.
 *
 * Semantics:
 * - Only ws:// and wss:// URLs are accepted (API validation enforces this;
 *   the worker also rejects other schemes defensively without I/O).
 * - The handshake upgrades with HTTP/1.1 over the target path + query,
 *   including custom upgrade-request headers (stored in `httpHeaders`, shared
 *   with the HTTP monitor field). Reserved handshake headers
 *   (Connection/Upgrade/Sec-WebSocket-Key/Version) cannot be overridden.
 * - The response must be HTTP 101 with `Upgrade: websocket` and a correct
 *   `Sec-WebSocket-Accept` digest for the generated key.
 * - wss:// uses TLS. `ignoreTlsErrors` disables certificate verification
 *   (self-signed internal endpoints); TLS/handshake errors fail the check.
 * - One bounded timeout covers DNS/TCP/TLS connect, the request, and the
 *   upgrade response. Timeout reports responseTimeMs null.
 * - Scope is the opening handshake only: after a successful upgrade the
 *   socket is closed cleanly; no application messages are sent or awaited.
 */
export interface WebsocketCheckOptions {
  headers?: Record<string, string> | null;
  ignoreTlsErrors?: boolean;
}

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const RESERVED_HEADERS = new Set([
  "connection",
  "upgrade",
  "sec-websocket-key",
  "sec-websocket-version",
]);

export function websocketHandshakeKey(): string {
  return crypto.randomBytes(16).toString("base64");
}

export function websocketAcceptValue(key: string): string {
  return crypto.createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
}

/** Build the HTTP(S) client request options for a WebSocket handshake. */
export function websocketRequestOptions(
  target: string,
  ignoreTlsErrors: boolean,
  key: string,
  headers?: Record<string, string> | null,
): { secure: boolean; options: https.RequestOptions } | null {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return null;
  }
  if (url.protocol !== "ws:" && url.protocol !== "wss:") return null;
  const secure = url.protocol === "wss:";
  const hostname = url.hostname.replace(/^\[|\]$/g, "");

  const requestHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (typeof value !== "string") continue;
    if (RESERVED_HEADERS.has(name.toLowerCase())) continue;
    requestHeaders[name] = value;
  }
  requestHeaders.Connection = "Upgrade";
  requestHeaders.Upgrade = "websocket";
  requestHeaders["Sec-WebSocket-Version"] = "13";
  requestHeaders["Sec-WebSocket-Key"] = key;
  if (!Object.keys(requestHeaders).some((name) => name.toLowerCase() === "host")) {
    requestHeaders.Host = url.host;
  }

  const options: https.RequestOptions = {
    hostname,
    port: url.port ? Number(url.port) : secure ? 443 : 80,
    path: `${url.pathname || "/"}${url.search}`,
    method: "GET",
    headers: requestHeaders,
    agent: false,
  };
  if (secure) {
    options.rejectUnauthorized = !ignoreTlsErrors;
    if (net.isIP(hostname) === 0) options.servername = hostname;
  }
  return { secure, options };
}

/** Masked client Close frame (opcode 8, status code 1000). */
export function buildCloseFrame(code = 1000): Buffer {
  const mask = crypto.randomBytes(4);
  const payload = Buffer.alloc(2);
  payload.writeUInt16BE(code, 0);
  const masked = Buffer.alloc(2);
  for (let i = 0; i < 2; i++) masked[i] = payload[i]! ^ mask[i]!;
  return Buffer.concat([Buffer.from([0x88, 0x82]), mask, masked]);
}

export async function runWebsocketCheck(
  target: string,
  timeoutMs: number,
  options: WebsocketCheckOptions = {},
): Promise<CheckOutcome> {
  const started = performance.now();
  const key = websocketHandshakeKey();
  const built = websocketRequestOptions(
    target,
    options.ignoreTlsErrors === true,
    key,
    options.headers,
  );
  if (!built) {
    return {
      ok: false,
      responseTimeMs: Math.round(performance.now() - started),
      error: "websocket monitor requires a ws:// or wss:// URL",
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    let request: http.ClientRequest | null = null;
    let upgradedSocket: net.Socket | null = null;

    const finish = (outcome: CheckOutcome, keepSocket = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!keepSocket) {
        try {
          request?.destroy();
        } catch {
          // ignore cleanup errors
        }
        try {
          upgradedSocket?.destroy();
        } catch {
          // ignore cleanup errors
        }
      }
      resolve(outcome);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, responseTimeMs: null, error: `timeout after ${timeoutMs}ms` });
    }, timeoutMs);

    const fail = (error: string) => {
      finish({ ok: false, responseTimeMs: Math.round(performance.now() - started), error });
    };

    try {
      const transport = built.secure ? https : http;
      const req = transport.request(built.options);
      request = req;

      req.on("upgrade", (res, socket, _head) => {
        upgradedSocket = socket;
        if (res.statusCode !== 101) {
          fail(`expected 101 Switching Protocols, got ${res.statusCode ?? "unknown"}`);
          return;
        }
        const upgrade = String(res.headers.upgrade ?? "").toLowerCase();
        if (upgrade !== "websocket") {
          fail(`unexpected Upgrade header "${String(res.headers.upgrade ?? "")}"`);
          return;
        }
        const expectedAccept = websocketAcceptValue(key);
        const accept = String(res.headers["sec-websocket-accept"] ?? "").trim();
        if (accept !== expectedAccept) {
          fail("invalid Sec-WebSocket-Accept header");
          return;
        }

        const responseTimeMs = Math.round(performance.now() - started);
        finish({ ok: true, responseTimeMs, error: null }, true);
        try {
          socket.on("error", () => undefined);
          socket.write(buildCloseFrame(1000));
          socket.end();
          socket.unref();
          const killTimer = setTimeout(() => {
            try {
              socket.destroy();
            } catch {
              // ignore cleanup errors
            }
          }, 250);
          killTimer.unref();
          socket.once("close", () => clearTimeout(killTimer));
        } catch {
          socket.destroy();
        }
      });

      req.on("response", (res) => {
        res.resume();
        fail(`expected 101 Switching Protocols, got ${res.statusCode ?? "unknown"}`);
      });

      req.on("error", (err) => {
        fail(err.message);
      });

      req.end();
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });
}
