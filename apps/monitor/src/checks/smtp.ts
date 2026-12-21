import net from "node:net";
import tls from "node:tls";
import type { CheckOutcome } from "@staysgreen/db";

/**
 * SMTP handshake check: connects to host:port (default 25), expects a 220
 * greeting, sends EHLO, requires a 250 response, and optionally negotiates
 * STARTTLS (then verifies the upgraded session with a second EHLO).
 *
 * Documented scope:
 * - Basic SMTP availability handshake only: greeting + EHLO (+ optional
 *   STARTTLS upgrade + EHLO). No MAIL FROM/RCPT TO/DATA, no authentication
 *   and no message delivery — this is not an open-relay or deliverability test.
 * - Multi-line replies (`250-…` continuations terminated by `250 …`) are
 *   parsed according to RFC 5321.
 * - `smtpStartTls` requests STARTTLS; if the server does not advertise it the
 *   check fails with a clear error. When enabled, the upgraded TLS session
 *   requires a valid certificate unless the monitor's `ignoreTlsErrors` is
 *   set (self-signed internal SMTP relays).
 * - One bounded timeout covers connect, all commands/replies and the TLS
 *   handshake. Timeouts report responseTimeMs null.
 */
export interface SmtpCheckOptions {
  startTls?: boolean;
  ignoreTlsErrors?: boolean;
  /** EHLO argument / client identity. */
  ehloName?: string;
}

export interface SmtpReply {
  code: number;
  lines: string[];
}

function replyText(reply: SmtpReply): string {
  return reply.lines.join(" ").trim();
}

/** Buffers socket data and resolves complete (possibly multi-line) SMTP replies. */
class SmtpReplyQueue {
  private buffer = "";
  private currentLines: string[] = [];
  private replies: SmtpReply[] = [];
  private waiters: Array<{
    resolve: (reply: SmtpReply) => void;
    reject: (err: Error) => void;
  }> = [];
  private failure: Error | null = null;
  private disposed = false;

  constructor(private readonly socket: net.Socket | tls.TLSSocket) {
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("end", this.onEnd);
    socket.on("close", this.onClose);
  }

  private onData = (chunk: Buffer | string) => {
    if (this.disposed) return;
    this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      let line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      this.consumeLine(line);
      if (this.failure) return;
      newline = this.buffer.indexOf("\n");
    }
  };

  private consumeLine(line: string) {
    if (line.length === 0) return;
    const match = /^(\d{3})([ -]?)(.*)$/.exec(line);
    if (!match) {
      this.fail(new Error(`unexpected SMTP response: ${line.slice(0, 120)}`));
      return;
    }
    const code = Number(match[1]);
    const separator = match[2] || " ";
    const text = match[3] ?? "";
    this.currentLines.push(text);
    if (separator !== "-") {
      const reply: SmtpReply = { code, lines: this.currentLines };
      this.currentLines = [];
      const waiter = this.waiters.shift();
      if (waiter) waiter.resolve(reply);
      else this.replies.push(reply);
    }
  }

  private onError = (err: Error) => {
    if (!this.disposed) this.fail(err);
  };

  private onEnd = () => {
    if (!this.disposed) this.fail(new Error("SMTP connection closed before response completed"));
  };

  private onClose = () => {
    if (!this.disposed) this.fail(new Error("SMTP connection closed before response completed"));
  };

  private fail(err: Error) {
    if (this.failure) return;
    this.failure = err;
    for (const waiter of this.waiters.splice(0)) waiter.reject(err);
  }

  next(): Promise<SmtpReply> {
    if (this.replies.length > 0) return Promise.resolve(this.replies.shift()!);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.socket.removeListener("data", this.onData);
    this.socket.removeListener("error", this.onError);
    this.socket.removeListener("end", this.onEnd);
    this.socket.removeListener("close", this.onClose);
    const error = new Error("SMTP check finished");
    for (const waiter of this.waiters.splice(0)) waiter.reject(error);
  }
}

function connectTcp(host: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const onError = (err: Error) => {
      socket.destroy();
      reject(err);
    };
    socket.once("error", onError);
    socket.once("connect", () => {
      socket.removeListener("error", onError);
      resolve(socket);
    });
  });
}

function writeLine(socket: net.Socket | tls.TLSSocket, line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.write(`${line}\r\n`, (err?: Error | null) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function upgradeToTls(
  socket: net.Socket,
  host: string,
  ignoreTlsErrors: boolean,
): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const tlsSocket = tls.connect({
      socket,
      ...(net.isIP(host) === 0 ? { servername: host } : {}),
      rejectUnauthorized: !ignoreTlsErrors,
    });
    const onError = (err: Error) => {
      tlsSocket.destroy();
      reject(err);
    };
    tlsSocket.once("error", onError);
    tlsSocket.once("secureConnect", () => {
      tlsSocket.removeListener("error", onError);
      resolve(tlsSocket);
    });
  });
}

/** Whether an EHLO capability list advertises STARTTLS. */
export function advertisesStartTls(reply: SmtpReply): boolean {
  return reply.lines.some((line) => /^STARTTLS(?:\s|$)/i.test(line.trim()));
}

export async function runSmtpCheck(
  host: string,
  port: number,
  timeoutMs: number,
  options: SmtpCheckOptions = {},
): Promise<CheckOutcome> {
  const started = performance.now();
  const ehloName = options.ehloName ?? "staysgreen.local";
  const wantsStartTls = options.startTls === true;

  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let activeSocket: net.Socket | tls.TLSSocket | null = null;
    let queue: SmtpReplyQueue | null = null;

    const finish = (outcome: CheckOutcome, keepSocket = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      queue?.dispose();
      queue = null;
      if (!keepSocket) {
        try {
          activeSocket?.destroy();
        } catch {
          // ignore cleanup errors
        }
      }
      resolve(outcome);
    };

    const fail = (error: string) => {
      finish({
        ok: false,
        responseTimeMs: timedOut ? null : Math.round(performance.now() - started),
        error,
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        activeSocket?.destroy();
      } catch {
        // ignore cleanup errors
      }
      finish({ ok: false, responseTimeMs: null, error: `timeout after ${timeoutMs}ms` });
    }, timeoutMs);

    const run = async () => {
      let socket: net.Socket | tls.TLSSocket = await connectTcp(host, port);
      if (settled) {
        socket.destroy();
        return;
      }
      activeSocket = socket;
      queue = new SmtpReplyQueue(socket);

      const command = async (line: string): Promise<SmtpReply> => {
        if (settled) throw new Error("check already finished");
        await writeLine(socket, line);
        return queue!.next();
      };

      let greeting: SmtpReply;
      try {
        greeting = await queue.next();
      } catch (err) {
        if (timedOut) return;
        throw err;
      }
      if (greeting.code !== 220) {
        const text = replyText(greeting);
        return fail(`expected 220 greeting, got ${greeting.code}${text ? ` ${text}` : ""}`);
      }

      const ehlo = await command(`EHLO ${ehloName}`);
      if (ehlo.code !== 250) {
        const text = replyText(ehlo);
        return fail(`EHLO failed: ${ehlo.code}${text ? ` ${text}` : ""}`);
      }

      let tlsActive = false;
      if (wantsStartTls) {
        if (!advertisesStartTls(ehlo)) {
          return fail("server does not advertise STARTTLS");
        }
        const startTlsReply = await command("STARTTLS");
        if (startTlsReply.code !== 220) {
          const text = replyText(startTlsReply);
          return fail(
            `STARTTLS rejected: ${startTlsReply.code}${text ? ` ${text}` : ""}`,
          );
        }
        queue.dispose();
        queue = null;
        if (settled) return;
        const tlsSocket = await upgradeToTls(
          socket as net.Socket,
          host,
          options.ignoreTlsErrors === true,
        );
        if (settled) {
          tlsSocket.destroy();
          return;
        }
        activeSocket = tlsSocket;
        socket = tlsSocket;
        queue = new SmtpReplyQueue(tlsSocket);
        const ehloTls = await command(`EHLO ${ehloName}`);
        if (ehloTls.code !== 250) {
          const text = replyText(ehloTls);
          return fail(
            `EHLO after STARTTLS failed: ${ehloTls.code}${text ? ` ${text}` : ""}`,
          );
        }
        tlsActive = true;
      }

      // Handshake verified: send QUIT and close without making success depend
      // on the server answering QUIT promptly.
      const responseTimeMs = Math.round(performance.now() - started);
      const message = tlsActive ? "STARTTLS active" : null;
      const closeSocket = socket;
      try {
        closeSocket.on("error", () => undefined);
        closeSocket.write("QUIT\r\n");
        closeSocket.end();
      } catch {
        // socket already gone; handshake still succeeded
      }
      finish({ ok: true, responseTimeMs, error: null, message }, true);
      try {
        closeSocket.unref();
      } catch {
        // ignore
      }
      const killTimer = setTimeout(() => {
        try {
          closeSocket.destroy();
        } catch {
          // ignore
        }
      }, 250);
      killTimer.unref();
      closeSocket.once("close", () => clearTimeout(killTimer));
    };

    void run().catch((err) => {
      if (settled) return;
      if (timedOut) {
        finish({ ok: false, responseTimeMs: null, error: `timeout after ${timeoutMs}ms` });
        return;
      }
      fail(err instanceof Error ? err.message : String(err));
    });
  });
}
