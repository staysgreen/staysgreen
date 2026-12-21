import type { MonitorRegionStatus } from "./api";

export type RegionHealth = "up" | "degraded" | "down" | "pending" | "stale";

/** Staleness wins: a stale row never counts as a fresh failing/healthy region. */
export function regionHealth(
  region: Pick<MonitorRegionStatus, "status" | "stale">,
): RegionHealth {
  if (region.stale) return "stale";
  if (region.status === "degraded") return "degraded";
  if (region.status === "down") return "down";
  if (region.status === "up") return "up";
  return "pending";
}

export function regionHealthLabel(health: RegionHealth): string {
  return health;
}

export function regionHealthDotClass(health: RegionHealth): string {
  switch (health) {
    case "up":
      return "bg-up";
    case "down":
      return "bg-down";
    case "degraded":
      return "bg-degraded";
    case "pending":
      return "bg-pending";
    default:
      return "bg-paused";
  }
}

export function regionHealthTextClass(health: RegionHealth): string {
  switch (health) {
    case "up":
      return "text-up-text";
    case "down":
      return "text-down-text";
    case "degraded":
      return "text-degraded-text";
    case "pending":
      return "text-pending-text";
    default:
      return "text-muted-foreground";
  }
}

/** Response time cell: "—" when unknown, otherwise rounded milliseconds. */
export function formatRegionResponseTime(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "–";
  return `${Math.round(ms)} ms`;
}

/**
 * Compact "time ago" label for a region's last check, with injectable `now`
 * for deterministic tests. Null/invalid timestamps degrade to "never"/"unknown".
 */
export function formatRegionLastCheck(
  iso: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!iso) return "never";
  const checked = new Date(iso);
  const ms = checked.getTime();
  if (!Number.isFinite(ms) || !Number.isFinite(now.getTime())) return "unknown";
  const seconds = Math.max(0, Math.round((now.getTime() - ms) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

export interface RegionSummary {
  total: number;
  up: number;
  degraded: number;
  down: number;
  pending: number;
  stale: number;
}

/** Counts per effective health bucket (stale overrides the stored status). */
export function summarizeRegions(
  regions: Array<Pick<MonitorRegionStatus, "status" | "stale">>,
): RegionSummary {
  const summary: RegionSummary = {
    total: regions.length,
    up: 0,
    degraded: 0,
    down: 0,
    pending: 0,
    stale: 0,
  };
  for (const region of regions) {
    summary[regionHealth(region)] += 1;
  }
  return summary;
}

/**
 * Short human summary for the panel header, e.g. "2 up · 1 down · 1 stale".
 * Zero-count buckets are omitted; empty list yields "No regions reporting".
 */
export function regionsSummaryLabel(summary: RegionSummary): string {
  if (summary.total === 0) return "No regions reporting";
  const parts: string[] = [];
  if (summary.up > 0) parts.push(`${summary.up} up`);
  if (summary.degraded > 0) parts.push(`${summary.degraded} degraded`);
  if (summary.down > 0) parts.push(`${summary.down} down`);
  if (summary.pending > 0) parts.push(`${summary.pending} pending`);
  if (summary.stale > 0) parts.push(`${summary.stale} stale`);
  return parts.join(" · ");
}

/**
 * Show the regional panel when there is regional data to display OR the
 * monitor explicitly requires more than one failing region (so an empty panel
 * still explains what is missing on a fresh multi-region setup).
 */
export function shouldShowRegionalPanel(
  minFailedRegions: number,
  regionCount: number,
): boolean {
  return minFailedRegions > 1 || regionCount > 0;
}

/** Clamp the form's confirming-regions input into its valid 1..10 range. */
export function normalizeMinFailedRegions(raw: string | number | null | undefined): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return 1;
  return Math.min(10, Math.max(1, Math.trunc(n)));
}

/** Secondary line under a region name: failures and last error when present. */
export function regionDetailLine(
  region: Pick<MonitorRegionStatus, "consecutiveFailures" | "lastError" | "status" | "stale">,
): string | null {
  const health = regionHealth(region);
  const parts: string[] = [];
  if (region.consecutiveFailures > 0) {
    parts.push(
      `${region.consecutiveFailures} consecutive failure${region.consecutiveFailures === 1 ? "" : "s"}`,
    );
  }
  if (region.lastError && (health === "down" || health === "pending")) {
    parts.push(region.lastError);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}
