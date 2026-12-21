import { headers } from "next/headers";
import { resolveForwardedClientIp } from "./security";

/**
 * Server-side helpers forward the real client IP to the API so the shared
 * PostgreSQL rate limiter and login lockout see one browser, not every
 * request collapsed onto the status-page container's address.
 */
export async function forwardedClientHeaders(): Promise<Record<string, string>> {
  try {
    const clientIp = resolveForwardedClientIp(await headers());
    return clientIp ? { "x-forwarded-for": clientIp } : {};
  } catch {
    return {};
  }
}
