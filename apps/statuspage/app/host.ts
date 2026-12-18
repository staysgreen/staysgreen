/**
 * Host-header helpers shared by the statuspage root route and domain lookup.
 * Custom domains are only served when verified by the API, so the root route
 * must distinguish the app's own primary hosts from unverified custom hosts.
 */

/** Normalizes a Host header: lowercase, without port; null when empty. */
export function normalizeHost(host: string | null): string | null {
  if (!host) return null;
  const normalized = host.trim().toLowerCase().split(":")[0];
  return normalized || null;
}

/** True when the host belongs to this app: primary hosts or localhost (dev). */
export function isPrimaryHost(host: string | null, primaryHosts: readonly string[]): boolean {
  const normalized = normalizeHost(host);
  if (!normalized) return false;
  return normalized === "localhost" || primaryHosts.includes(normalized);
}
