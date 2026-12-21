/**
 * Pure grouping logic for the public status page (unit-tested; no React).
 *
 * Layout rule: groups and ungrouped monitors share one ordering space
 * (`position`). A group renders at its own position and its members render
 * inside it, in page order. Pages saved before positions were shared still
 * have colliding values (groups 0..m-1, monitors 0..n-1); those fall back to
 * the legacy "groups first, then ungrouped monitors" layout so an upgrade
 * never reshuffles a published page.
 */

import type { PublicMonitor } from "./view";

export interface PublicGroup {
  id: string;
  name: string;
  monitorIds: string[];
  /** Position in the page's shared group/monitor ordering. */
  position?: number;
}

/** Per-group aggregate status derived only from member monitors. */
export type GroupStatus =
  | "operational"
  | "degraded"
  | "partial_outage"
  | "major_outage"
  | "maintenance";

export const GROUP_STATUS_LABELS: Record<GroupStatus, string> = {
  operational: "operational",
  degraded: "degraded",
  partial_outage: "partial outage",
  major_outage: "major outage",
  maintenance: "maintenance",
};

/** Human/accessible label for a group status (never color-only). */
export function groupStatusLabel(status: GroupStatus): string {
  return GROUP_STATUS_LABELS[status];
}

type MemberState = "up" | "down" | "degraded" | "maintenance";

function normalizeMemberState(
  member: Pick<PublicMonitor, "status" | "isInMaintenance">,
): MemberState {
  // A monitor under an active maintenance window (or reporting the
  // maintenance state) is silenced, not failing — even if its last check
  // status was "down".
  if (member.isInMaintenance || member.status === "maintenance") return "maintenance";
  if (member.status === "up") return "up";
  if (member.status === "down") return "down";
  // degraded, paused, pending and any unknown/future status are grouped as
  // degraded so every combination renders a meaningful label.
  return "degraded";
}

/**
 * Aggregates member monitor states into a clear group-level label:
 * - empty group → operational
 * - any down member → major outage when every member is down, else partial outage
 * - any degraded / paused / pending / unknown member → degraded
 * - any maintenance member (and nothing worse) → maintenance
 * - all up → operational
 */
export function deriveGroupStatus(
  members: Array<Pick<PublicMonitor, "status" | "isInMaintenance">>,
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

/** One top-level entry of the page: a group section or a loose monitor. */
export type LayoutItem =
  | { type: "group"; id: string; name: string; status: GroupStatus; monitors: PublicMonitor[] }
  | { type: "monitor"; monitor: PublicMonitor };

export interface GroupedLayout {
  /** Groups and ungrouped monitors, in page order. */
  items: LayoutItem[];
}

/**
 * Splits a page's monitors into ordered groups and ungrouped monitors and
 * merges both into one ordered list.
 *
 * Monitors whose groupId is missing from `groups` (stale data) render loose.
 */
export function layoutGroups(page: { monitors: PublicMonitor[]; groups?: PublicGroup[] }): GroupedLayout {
  const groups = page.groups ?? [];
  const byId = new Map(page.monitors.map((m) => [m.id, m]));
  const grouped = new Set<string>();

  const sections = groups.map((g) => {
    const monitors = g.monitorIds
      .map((id) => byId.get(id))
      .filter((m): m is PublicMonitor => Boolean(m));
    for (const m of monitors) grouped.add(m.id);
    return {
      type: "group" as const,
      id: g.id,
      name: g.name,
      status: deriveGroupStatus(monitors),
      monitors,
      position: g.position ?? 0,
    };
  });

  const loose = page.monitors
    .filter((m) => !grouped.has(m.id))
    .map((m) => ({ type: "monitor" as const, monitor: m, position: m.position ?? 0 }));

  const topLevel = [...sections, ...loose];
  const used = new Set<number>();
  let sharedOrdering = true;
  for (const item of topLevel) {
    if (used.has(item.position)) {
      sharedOrdering = false;
      break;
    }
    used.add(item.position);
  }

  const ordered = sharedOrdering ? [...topLevel].sort((a, b) => a.position - b.position) : topLevel;
  return { items: ordered.map(({ position: _position, ...item }) => item) };
}

/** Badge color class per group status (shared with the designer preview). */
export function groupStatusClass(status: GroupStatus): string {
  switch (status) {
    case "major_outage":
      return "sp-down";
    case "partial_outage":
      return "sp-partial";
    case "degraded":
      return "sp-degraded";
    case "maintenance":
      return "sp-maintenance";
    default:
      return "sp-ok";
  }
}
