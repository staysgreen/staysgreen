import tls from "node:tls";
import type { CheckOutcome } from "@staysgreen/db";

/**
 * SSL certificate check: connects to host:port over TLS and reports the
 * certificate's expiry and validity. Pure Node `tls` — no external binaries.
 *
 * Semantics (documented in the PR):
 * - expired / unreachable / handshake failure → ok: false (down)
 * - cert expires within the monitor's reminder window (expiryReminderDays)
 *   → still ok: true, but the outcome carries a `message` persisted on the
 *   check row so the UI can flag it ("expires in N days")
 * - self-signed / invalid certs fail by default (rejectUnauthorized); setting
 *   the monitor's `ignoreTlsErrors` accepts them — self-hosters often monitor
 *   internal TLS with private CAs. Expiry is still judged from the cert dates
 *   even when TLS errors are ignored, since expiry monitoring is the point.
 */
export interface SslCheckOptions {
  /** Warn (message on the ok check) when the cert expires within N days. */
  reminderDays?: number | null;
  /** Accept self-signed / otherwise invalid certificates (still checks expiry). */
  ignoreTlsErrors?: boolean;
}

/** `tls.connect` — injectable so tests can hand back a fake socket (ping.ts pattern). */
type TlsConnectFn = (options: tls.ConnectionOptions) => tls.TLSSocket;

const defaultTlsConnect: TlsConnectFn = tls.connect;

const DAY_MS = 86_400_000;

/** Extracts the expiry instant from a cert's `valid_to` (e.g. "Dec 14 23:59:59 2026 GMT"). */
export function certExpiryDate(cert: tls.PeerCertificate | Record<string, unknown>): Date | null {
  const validTo = (cert as { valid_to?: string }).valid_to;
  if (!validTo) return null;
  const date = new Date(validTo);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function runSslCheck(
  host: string,
  port: number,
  timeoutMs: number,
  options: SslCheckOptions = {},
  tlsConnect: TlsConnectFn = defaultTlsConnect,
): Promise<CheckOutcome> {
  const started = performance.now();
  const { reminderDays = null, ignoreTlsErrors = false } = options;

  const socket = tlsConnect({
    host,
    port,
    servername: host, // SNI — matters for internal hosts behind a shared IP
    rejectUnauthorized: !ignoreTlsErrors,
    timeout: timeoutMs,
  });

  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: CheckOutcome) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(outcome);
    };

    socket.once("error", (err) => {
      finish({
        ok: false,
        responseTimeMs: Math.round(performance.now() - started),
        error: err.message,
      });
    });

    socket.once("timeout", () => {
      finish({ ok: false, responseTimeMs: null, error: `timeout after ${timeoutMs}ms` });
    });

    socket.once("secureConnect", () => {
      // getPeerCertificate() returns {} when the peer presented no certificate
      const expiry = certExpiryDate(socket.getPeerCertificate());
      if (!expiry) {
        finish({ ok: false, responseTimeMs: null, error: "no certificate presented" });
        return;
      }

      const responseTimeMs = Math.round(performance.now() - started);
      const now = Date.now();
      const daysLeft = Math.ceil((expiry.getTime() - now) / DAY_MS);

      if (expiry.getTime() <= now) {
        // Expiry is judged from the cert dates even when TLS errors are ignored
        // — an expired certificate is never "up" for an expiry monitor.
        finish({
          ok: false,
          responseTimeMs,
          error: `certificate expired on ${expiry.toISOString().slice(0, 10)}`,
          sslExpiresAt: expiry,
        });
        return;
      }

      const message =
        reminderDays != null && daysLeft <= reminderDays
          ? `certificate expires in ${daysLeft} day(s) on ${expiry.toISOString().slice(0, 10)}`
          : null;

      finish({ ok: true, responseTimeMs, error: null, message, sslExpiresAt: expiry });
    });
  });
}
