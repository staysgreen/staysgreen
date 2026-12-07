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

/** Per-group mini-status: derived only from member monitors. */
export type GroupStatus = "operational" | "degraded" | "down";

/**
 * A monitor under an active maintenance window is not failing — it counts as
 * up for the group's mini-status (its own badge still shows "maintenance").
 */
export function deriveGroupStatus(members: Array<Pick<PublicMonitor, "status" | "isInMaintenance">>): GroupStatus {
  if (members.length === 0) return "operational";
  const effective = members.map((m) => (m.isInMaintenance ? "up" : m.status));
  if (effective.every((s) => s === "up")) return "operational";
  if (effective.some((s) => s === "down")) return "down";
  return "degraded";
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

/** Badge color class per mini-status (shared with the designer preview). */
export function groupStatusClass(status: GroupStatus): string {
  if (status === "down") return "sp-down";
  if (status === "degraded") return "sp-degraded";
  return "sp-ok";
}
