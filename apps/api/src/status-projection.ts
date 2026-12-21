/**
 * Pure projection helpers shared by the public status-page endpoints. Kept
 * free of drizzle/React so route handlers stay unit-testable with fake repos.
 */

export interface StatusPageMonitorRow {
  monitorId: string;
  displayName?: string | null;
  description?: string | null;
}

export interface MonitorOverride {
  displayName: string | null;
  description: string | null;
}

/** Trims an override string; blank or missing becomes null (no override). */
export function normalizeOverrideText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Map of monitorId -> normalized overrides (only monitors present in rows). */
export function buildMonitorOverrideMap(
  rows: ReadonlyArray<StatusPageMonitorRow>,
): Map<string, MonitorOverride> {
  const map = new Map<string, MonitorOverride>();
  for (const row of rows) {
    map.set(row.monitorId, {
      displayName: normalizeOverrideText(row.displayName),
      description: normalizeOverrideText(row.description),
    });
  }
  return map;
}

/** Public display name: page override when set, otherwise the monitor name. */
export function effectiveMonitorName(
  monitorId: string,
  fallbackName: string,
  overrides: ReadonlyMap<string, MonitorOverride>,
): string {
  return overrides.get(monitorId)?.displayName ?? fallbackName;
}

/** Replaces incident monitorName values with page-level overrides. */
export function applyMonitorNameOverrides<T extends { monitorId: string; monitorName: string }>(
  incidents: readonly T[],
  overrides: ReadonlyMap<string, MonitorOverride>,
): T[] {
  return incidents.map((incident) => {
    const name = overrides.get(incident.monitorId)?.displayName;
    return name && name !== incident.monitorName
      ? { ...incident, monitorName: name }
      : incident;
  });
}

/**
 * Pure group status aggregation, mirroring the public statuspage renderer:
 * - no members → operational
 * - any down member → major outage when every member is down, else partial outage
 * - degraded / paused / pending / unknown statuses → degraded
 * - maintenance (flag or status) wins over up when nothing is failing → maintenance
 * - otherwise operational
 */
export type GroupStatus =
  | "operational"
  | "degraded"
  | "partial_outage"
  | "major_outage"
  | "maintenance";

type MemberState = "up" | "down" | "degraded" | "maintenance";

function normalizeMemberState(member: {
  status: string;
  isInMaintenance?: boolean | null;
}): MemberState {
  if (member.isInMaintenance || member.status === "maintenance") return "maintenance";
  if (member.status === "up") return "up";
  if (member.status === "down") return "down";
  // degraded, paused, pending and any unknown state are shown as degraded
  return "degraded";
}

export function deriveGroupStatus(
  members: ReadonlyArray<{ status: string; isInMaintenance?: boolean | null }>,
): GroupStatus {
  if (members.length === 0) return "operational";
  const states = members.map(normalizeMemberState);
  const downCount = states.filter((s) => s === "down").length;
  if (downCount > 0) {
    return downCount === states.length ? "major_outage" : "partial_outage";
  }
  if (states.some((s) => s === "degraded")) return "degraded";
  if (states.some((s) => s === "maintenance")) return "maintenance";
  return "operational";
}
