/**
 * Custom domain normalization + DNS-based ownership verification.
 *
 * Flow: user adds a TXT record at `_monitoring-verify.<domain>` with the
 * token shown in the dashboard; verification resolves that name and looks
 * for the exact token.
 */
import { randomBytes } from "node:crypto";

export interface TxtResolver {
  resolveTxt(name: string): Promise<string[][]>;
}

/** Node's native DNS resolver — injectable replacement for tests. */
export const defaultResolver: TxtResolver = {
  async resolveTxt(name) {
    const { promises: dns } = await import("node:dns");
    return dns.resolveTxt(name);
  },
};

export function normalizeDomain(input: string): string | null {
  let value = input.trim().toLowerCase();
  // tolerate pasted URLs: https://status.example.com:443/ → status.example.com
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(value)) {
    try {
      value = new URL(value).hostname;
    } catch {
      return null;
    }
  }
  value = value.replace(/\/+$/, "").replace(/\.+$/, "");
  if (value.includes("@") || value.includes("/") || value.includes(":")) return null;
  // plain hostname (no wildcards, no underscores): at least one dot, valid labels
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(value)) {
    return null;
  }
  return value;
}

export const verifyTxtPrefix = "_monitoring-verify";

export function verificationTxtName(domain: string): string {
  return `${verifyTxtPrefix}.${domain}`;
}

export function generateVerificationToken(): string {
  return `monitoring-verification=${randomBytes(24).toString("hex")}`;
}

export async function checkDomainOwnership(
  domain: string,
  token: string,
  resolver: TxtResolver,
): Promise<{ verified: boolean; error: string | null }> {
  let records: string[][];
  try {
    records = await resolver.resolveTxt(verificationTxtName(domain));
  } catch (err) {
    return {
      verified: false,
      error: `DNS lookup failed for ${verificationTxtName(domain)}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const flat = records.flat();
  if (flat.some((value) => value.includes(token))) {
    return { verified: true, error: null };
  }
  return {
    verified: false,
    error: `No TXT record matching the verification token was found at ${verificationTxtName(domain)}`,
  };
}
