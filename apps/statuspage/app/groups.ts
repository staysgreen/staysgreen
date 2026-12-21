/**
 * Pure grouping logic for the public status page (unit-tested; no React).
 *
 * The implementation lives in @staysgreen/status-page-themes so the public
 * page and the dashboard preview share one ordering/status rule; this module
 * keeps the flat LayoutItem shape used by the statuspage app/tests.
 */

import {
  deriveGroupStatus,
  groupStatusClass,
  groupStatusLabel,
  layoutGroups as sharedLayoutGroups,
  type GroupStatus,
} from "@staysgreen/status-page-themes";
import type { PublicMonitor } from "./view";

export { deriveGroupStatus, groupStatusClass, groupStatusLabel };
export type { GroupStatus };

export interface PublicGroup {
  id: string;
  name: string;
  monitorIds: string[];
  /** Position in the page's shared group/monitor ordering. */
  position?: number;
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
export function layoutGroups(page: {
  monitors: PublicMonitor[];
  groups?: PublicGroup[];
}): GroupedLayout {
  const layout = sharedLayoutGroups(page);
  return {
    items: layout.items.map((item): LayoutItem => {
      if (item.type === "group") {
        return {
          type: "group",
          id: item.group.id,
          name: item.group.name,
          status: item.group.status,
          monitors: item.group.monitors as PublicMonitor[],
        };
      }
      return { type: "monitor", monitor: item.monitor as PublicMonitor };
    }),
  };
}
