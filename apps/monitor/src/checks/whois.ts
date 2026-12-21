import net from "node:net";
import type { CheckOutcome } from "@staysgreen/db";

/**
 * WHOIS / domain expiry check: connects to a WHOIS server on port 43, sends
 * the domain followed by CRLF, and parses the registration expiry date from
 * the response.
 *
 * Server resolution:
 * - If the monitor has an explicit `whoisServer`, query it directly.
 * - Otherwise query whois.iana.org for the TLD, follow the `refer:` /
 *   `whois:` referral hostname, then query that registry server for the full
 *   domain. One bounded deadline covers both queries.
 *
 * Semantics (mirrors the SSL certificate check):
 * - Already-expired domain → down (`domain expired on YYYY-MM-DD`), and the
 *   expiry date is still reported for storage.
 * - Valid domain within `expiryReminderDays` → up with a warning message
 *   (`domain expires in N day(s) on YYYY-MM-DD`); otherwise up silently.
 * - Unparseable response, no expiry field, "no match" responses, connection
 *   errors and timeouts → down with a descriptive error.
 *
 * The parser handles common registry formats (ISO 8601 with or without
 * time/zone, `YYYY-MM-DD`, `YYYY/MM/DD`, `13-Aug-2025`, `Aug 13, 2025`,
 * `13.08.2025`, and several field names) and prefers registry-level expiry
 * over registrar/other fields.
 */
export interface WhoisCheckOptions {
  /** Explicit WHOIS server hostname; null/undefined = IANA referral lookup. */
  server?: string | null;
  /** Registrar WHOIS port (default 43; overridable for non-standard servers). */
  port?: number;
  /** Warn while the domain expires within N days (still up). */
  reminderDays?: number | null;
  /** IANA bootstrap server (default whois.iana.org). */
  ianaServer?: string;
  /** IANA bootstrap port (default 43). */
  ianaPort?: number;
  /** Injectable clock for deterministic tests. */
  now?: Date;
}

export type WhoisQueryFn = (
  host: string,
  port: number,
  query: string,
  timeoutMs: number,
) => Promise<string>;

const DAY_MS = 86_400_000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const DEFAULT_IANA_SERVER = "whois.iana.org";
const DEFAULT_PORT = 43;

function isHostname(value: string): boolean {
  if (!value || value.length > 253) return false;
  if (/[\s/:@]/.test(value)) return false;
  return value
    .split(".")
    .every((label) => /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label));
}

/** Query a WHOIS server over TCP port 43 (or the injected port) with a byte cap. */
export function queryWhois(
  host: string,
  port: number,
  query: string,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const succeed = (value: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(err);
    };

    const timer = setTimeout(() => {
      fail(new Error(`WHOIS query to ${host}:${port} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.once("connect", () => {
      socket.write(`${query}\r\n`);
    });
    socket.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_RESPONSE_BYTES) {
        fail(new Error(`WHOIS response from ${host} exceeds ${MAX_RESPONSE_BYTES} bytes`));
        return;
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    socket.once("end", () => {
      if (total === 0) {
        fail(new Error(`WHOIS connection to ${host}:${port} closed without a response`));
      } else {
        succeed(Buffer.concat(chunks).toString("utf8"));
      }
    });
    socket.once("close", () => {
      if (settled) return;
      if (total > 0) {
        succeed(Buffer.concat(chunks).toString("utf8"));
      } else {
        fail(new Error(`WHOIS connection to ${host}:${port} closed without a response`));
      }
    });
    socket.once("error", (err) => {
      fail(err);
    });
  });
}

/** Extract the referral hostname from an IANA WHOIS bootstrap response. */
export function parseIanaReferral(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:refer|whois)\s*:\s*([^\s#]+)/i.exec(line);
    if (!match?.[1]) continue;
    const host = match[1]
      .replace(/^whois:\/\//i, "")
      .replace(/\/+$/, "")
      .toLowerCase();
    if (isHostname(host)) return host;
  }
  return null;
}

const NO_MATCH_PATTERNS = [
  /^\s*no match\b/im,
  /^\s*no entries found\b/im,
  /^\s*no data found\b/im,
  /^\s*no object found\b/im,
  /^\s*no such domain\b/im,
  /^\s*domain not found\b/im,
  /^\s*not found\b/im,
  /^\s*(?:domain\s+)?status\s*:\s*(?:free|available)\b/im,
];

/** True for the common "domain does not exist / is available" WHOIS replies. */
export function isWhoisNoMatch(text: string): boolean {
  return NO_MATCH_PATTERNS.some((pattern) => pattern.test(text));
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function monthFromName(name: string): number | null {
  const key = name.toLowerCase();
  return MONTHS[key] ?? MONTHS[key.slice(0, 3)] ?? null;
}

function buildUtcDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
  tz?: string,
): Date | null {
  if (year < 1970 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 60) return null;
  let time = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(time);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  if (tz && tz.toUpperCase() !== "Z") {
    const sign = tz.startsWith("+") ? 1 : -1;
    const digits = tz.slice(1).replace(":", "");
    const offsetHours = Number(digits.slice(0, 2));
    const offsetMinutes = Number(digits.slice(2, 4) || "0");
    if (Number.isFinite(offsetHours) && Number.isFinite(offsetMinutes)) {
      time -= sign * (offsetHours * 60 + offsetMinutes) * 60_000;
    }
  }
  return new Date(time);
}

/** Parse one WHOIS date value robustly (returns UTC instants). */
export function parseWhoisDate(raw: string): Date | null {
  let value = raw.trim().replace(/\s+/g, " ");
  value = value.replace(/^["']|["']$/g, "");
  if (!value) return null;
  // Optional weekday prefix ("Wed, 13 Aug 2025 ...")
  value = value.replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i, "");

  // ISO / SQL style: 2025-08-13[T ]04:00:00[.0][Z|+HH:MM]
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?\s*(Z|[+-]\d{2}:?\d{2})?)?/i.exec(
    value,
  );
  if (m) {
    const frac = m[7] ? Number(m[7].padEnd(3, "0").slice(0, 3)) : 0;
    return buildUtcDate(
      Number(m[1]),
      Number(m[2]),
      Number(m[3]),
      Number(m[4] ?? 0),
      Number(m[5] ?? 0),
      Number(m[6] ?? 0),
      frac,
      m[8],
    );
  }

  // 2025/08/13 (also with time and optional JST etc. — date-only is enough)
  m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(value);
  if (m) return buildUtcDate(Number(m[1]), Number(m[2]), Number(m[3]));

  // 2025.08.13
  m = /^(\d{4})\.(\d{1,2})\.(\d{1,2})/.exec(value);
  if (m) return buildUtcDate(Number(m[1]), Number(m[2]), Number(m[3]));

  // 13-Aug-2025 / 13 Aug 2025 [00:00:00]
  m = /^(\d{1,2})(?:st|nd|rd|th)?[-\s]([A-Za-z]{3,9})[-\s](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(
    value,
  );
  if (m) {
    const month = monthFromName(m[2]!);
    if (month !== null) {
      return buildUtcDate(
        Number(m[3]),
        month,
        Number(m[1]),
        Number(m[4] ?? 0),
        Number(m[5] ?? 0),
        Number(m[6] ?? 0),
      );
    }
  }

  // Aug 13, 2025 / August 13 2025 [04:00:00]
  m = /^([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(
    value,
  );
  if (m) {
    const month = monthFromName(m[1]!);
    if (month !== null) {
      return buildUtcDate(
        Number(m[3]),
        month,
        Number(m[2]),
        Number(m[4] ?? 0),
        Number(m[5] ?? 0),
        Number(m[6] ?? 0),
      );
    }
  }

  // 13.08.2025 / 13/08/2025 (day-first, common in WHOIS)
  m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
  if (m) {
    return buildUtcDate(
      Number(m[3]),
      Number(m[2]),
      Number(m[1]),
      Number(m[4] ?? 0),
      Number(m[5] ?? 0),
      Number(m[6] ?? 0),
    );
  }

  return null;
}

/** Field names holding an expiry date, most authoritative first. */
const EXPIRY_KEYS: RegExp[] = [
  /^registry expiry date$/,
  /^registrar registration expiration date$/,
  /^domain expiration date$/,
  /^(?:expiration|expiry) (?:date|time)$/,
  /^paid-till$/,
  /^renewal date$/,
  /^valid until$/,
  /^expire[sd]?$/,
  /^expiry$/,
  /^expiration$/,
];

/** Find and parse the domain expiry date from a WHOIS response. */
export function parseWhoisExpiry(text: string): Date | null {
  const byKey = new Map<string, string[]>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%") || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line
      .slice(0, colon)
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
    const value = line.slice(colon + 1).trim();
    if (!value) continue;
    const existing = byKey.get(key);
    if (existing) existing.push(value);
    else byKey.set(key, [value]);
  }

  for (const keyPattern of EXPIRY_KEYS) {
    for (const [key, values] of byKey) {
      if (!keyPattern.test(key)) continue;
      for (const value of values) {
        const parsed = parseWhoisDate(value);
        if (parsed) return parsed;
      }
    }
  }

  // Fallback for label formats without "key: value" (e.g. 有効期限 2025/08/31).
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*\[?有効期限\]?\s*[:：]?\s*(.+)$/.exec(line);
    if (!m?.[1]) continue;
    const parsed = parseWhoisDate(m[1]);
    if (parsed) return parsed;
  }
  return null;
}

export async function runWhoisCheck(
  domain: string,
  timeoutMs: number,
  options: WhoisCheckOptions = {},
): Promise<CheckOutcome> {
  const started = performance.now();
  const clockNow = options.now ?? new Date();
  const deadline = Date.now() + timeoutMs;
  const remaining = () => deadline - Date.now();
  const registrarPort = options.port ?? DEFAULT_PORT;
  const ianaServer = options.ianaServer ?? DEFAULT_IANA_SERVER;
  const ianaPort = options.ianaPort ?? DEFAULT_PORT;
  const timeoutError = () => new Error(`WHOIS query timed out after ${timeoutMs}ms`);

  try {
    let server = options.server?.trim() || null;
    if (!server) {
      const tld = domain.toLowerCase().split(".").pop() ?? "";
      if (!tld) {
        return {
          ok: false,
          responseTimeMs: Math.round(performance.now() - started),
          error: "invalid domain for WHOIS lookup",
        };
      }
      const rem = remaining();
      if (rem <= 0) throw timeoutError();
      const bootstrap = await queryWhois(ianaServer, ianaPort, tld, rem);
      const referral = parseIanaReferral(bootstrap);
      if (!referral) {
        return {
          ok: false,
          responseTimeMs: Math.round(performance.now() - started),
          error: `could not resolve WHOIS server for .${tld} from IANA`,
        };
      }
      server = referral;
    }

    const rem = remaining();
    if (rem <= 0) throw timeoutError();
    const response = await queryWhois(server, registrarPort, domain, rem);
    const responseTimeMs = Math.round(performance.now() - started);

    if (isWhoisNoMatch(response)) {
      return {
        ok: false,
        responseTimeMs,
        error: `domain not found in WHOIS (${domain})`,
      };
    }
    const expiry = parseWhoisExpiry(response);
    if (!expiry) {
      return {
        ok: false,
        responseTimeMs,
        error: "could not determine domain expiry date from WHOIS response",
      };
    }
    const dateLabel = expiry.toISOString().slice(0, 10);
    if (expiry.getTime() <= clockNow.getTime()) {
      return {
        ok: false,
        responseTimeMs,
        error: `domain expired on ${dateLabel}`,
        domainExpiresAt: expiry,
      };
    }
    const daysLeft = Math.ceil((expiry.getTime() - clockNow.getTime()) / DAY_MS);
    const reminderDays = options.reminderDays ?? null;
    const message =
      reminderDays != null && daysLeft <= reminderDays
        ? `domain expires in ${daysLeft} day(s) on ${dateLabel}`
        : null;
    return {
      ok: true,
      responseTimeMs,
      error: null,
      message,
      domainExpiresAt: expiry,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isTimeout = /timed out|timeout after/i.test(message);
    return {
      ok: false,
      responseTimeMs: isTimeout ? null : Math.round(performance.now() - started),
      error: message,
    };
  }
}
