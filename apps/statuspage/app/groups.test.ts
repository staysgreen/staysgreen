import { describe, expect, it } from "vitest";
import {
  deriveGroupStatus,
  groupStatusClass,
  groupStatusLabel,
  layoutGroups,
  type GroupStatus,
} from "./groups";
import type { PublicMonitor } from "./view";

function monitor(id: string, status: string, isInMaintenance = false): PublicMonitor {
  return {
    id,
    name: `Monitor ${id}`,
    status,
    isInMaintenance,
    uptime24h: null,
    lastCheckedAt: null,
    recentChecks: [],
  };
}

describe("deriveGroupStatus", () => {
  it("is operational when every member is up", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "up")])).toBe("operational");
  });

  it("is operational for an empty group", () => {
    expect(deriveGroupStatus([])).toBe("operational");
  });

  it("is a partial outage when only some members are down", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "down")])).toBe("partial_outage");
    expect(deriveGroupStatus([monitor("a", "down"), monitor("b", "down"), monitor("c", "up")])).toBe(
      "partial_outage",
    );
  });

  it("is a major outage when every member is down", () => {
    expect(deriveGroupStatus([monitor("a", "down")])).toBe("major_outage");
    expect(deriveGroupStatus([monitor("a", "down"), monitor("b", "down")])).toBe("major_outage");
  });

  it("is degraded for degraded/pending/paused/unknown members when none are down", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "degraded")])).toBe("degraded");
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "pending")])).toBe("degraded");
    expect(deriveGroupStatus([monitor("a", "paused")])).toBe("degraded");
    expect(deriveGroupStatus([monitor("a", "something-new")])).toBe("degraded");
  });

  it("is degraded when any member has status degraded, but down still wins", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "degraded")])).toBe("degraded");
    expect(deriveGroupStatus([monitor("a", "degraded"), monitor("b", "down")])).toBe("partial_outage");
  });

  it("is maintenance when members are in maintenance and nothing is failing", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "degraded", true)])).toBe("maintenance");
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "down", true)])).toBe("maintenance");
    expect(deriveGroupStatus([monitor("a", "maintenance")])).toBe("maintenance");
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "maintenance")])).toBe("maintenance");
  });

  it("lets failures outrank maintenance and degradation", () => {
    expect(deriveGroupStatus([monitor("a", "down"), monitor("b", "down", true)])).toBe(
      "partial_outage",
    );
    expect(deriveGroupStatus([monitor("a", "degraded"), monitor("b", "down", true)])).toBe("degraded");
    expect(deriveGroupStatus([monitor("a", "down"), monitor("b", "maintenance")])).toBe(
      "partial_outage",
    );
    expect(deriveGroupStatus([monitor("a", "down", true), monitor("b", "pending")])).toBe("degraded");
  });
});

describe("groupStatusLabel / groupStatusClass", () => {
  const cases: Array<[GroupStatus, string, string]> = [
    ["operational", "operational", "sp-ok"],
    ["degraded", "degraded", "sp-degraded"],
    ["partial_outage", "partial outage", "sp-partial"],
    ["major_outage", "major outage", "sp-down"],
    ["maintenance", "maintenance", "sp-maintenance"],
  ];

  it("maps every status to a human label and badge class", () => {
    for (const [status, label, cls] of cases) {
      expect(groupStatusLabel(status)).toBe(label);
      expect(groupStatusClass(status)).toBe(cls);
    }
  });
});

describe("layoutGroups", () => {
  it("fallback: colliding positions keep groups first, then ungrouped monitors in page order", () => {
    const page = {
      monitors: [
        { ...monitor("m1", "up"), position: 0 },
        { ...monitor("m2", "down"), position: 1 },
        { ...monitor("m3", "up"), position: 2 },
      ],
      groups: [{ id: "g1", name: "Infra", monitorIds: ["m2", "m1"], position: 0 }],
    };
    const layout = layoutGroups(page);
    expect(layout.items).toHaveLength(2);
    const [group, loose] = layout.items;
    if (group?.type !== "group" || loose?.type !== "monitor") throw new Error("unexpected layout");
    expect(group.name).toBe("Infra");
    expect(group.status).toBe("partial_outage");
    expect(group.monitors.map((m) => m.id)).toEqual(["m2", "m1"]);
    expect(loose.monitor.id).toBe("m3");
  });

  it("honours shared positions: monitors and groups interleave", () => {
    const page = {
      monitors: [
        { ...monitor("m1", "up"), position: 1 },
        { ...monitor("m2", "up"), position: 3 },
        { ...monitor("m3", "down"), position: 4 },
      ],
      groups: [{ id: "g1", name: "Infra", monitorIds: ["m2", "m3"], position: 2 }],
    };
    const layout = layoutGroups(page);
    expect(
      layout.items.map((item) => (item.type === "group" ? `group:${item.name}` : item.monitor.id)),
    ).toEqual(["m1", "group:Infra"]);
    const group = layout.items[1];
    if (group?.type !== "group") throw new Error("expected a group");
    expect(group.monitors.map((m) => m.id)).toEqual(["m2", "m3"]);
  });

  it("places an empty group between two monitors", () => {
    const page = {
      monitors: [
        { ...monitor("m1", "up"), position: 0 },
        { ...monitor("m2", "up"), position: 2 },
      ],
      groups: [{ id: "g1", name: "Empty", monitorIds: [], position: 1 }],
    };
    const layout = layoutGroups(page);
    expect(
      layout.items.map((item) => (item.type === "group" ? `group:${item.name}` : item.monitor.id)),
    ).toEqual(["m1", "group:Empty", "m2"]);
  });

  it("keeps the current flat layout when there are no groups", () => {
    const page = {
      monitors: [
        { ...monitor("m1", "up"), position: 0 },
        { ...monitor("m2", "up"), position: 1 },
      ],
      groups: [],
    };
    const layout = layoutGroups(page);
    expect(layout.items.map((item) => (item.type === "monitor" ? item.monitor.id : null))).toEqual([
      "m1",
      "m2",
    ]);
  });

  it("treats monitors with a stale groupId as ungrouped", () => {
    const page = {
      monitors: [{ ...monitor("m1", "up"), position: 1 }],
      groups: [{ id: "g1", name: "Infra", monitorIds: [], position: 0 }],
    };
    const layout = layoutGroups(page);
    const group = layout.items[0];
    if (group?.type !== "group") throw new Error("expected a group");
    expect(group.monitors).toEqual([]);
    const loose = layout.items[1];
    if (loose?.type !== "monitor") throw new Error("expected a monitor");
    expect(loose.monitor.id).toBe("m1");
  });

  it("derives per-group mini-status independently", () => {
    const page = {
      monitors: [
        monitor("a", "up"),
        monitor("b", "pending"),
        monitor("c", "down"),
        monitor("d", "down"),
        monitor("e", "down"),
        monitor("f", "maintenance"),
      ],
      groups: [
        { id: "g1", name: "All good", monitorIds: ["a"], position: 0 },
        { id: "g2", name: "Wobbly", monitorIds: ["b"], position: 1 },
        { id: "g3", name: "Partial", monitorIds: ["c", "a"], position: 2 },
        { id: "g4", name: "Broken", monitorIds: ["d", "e"], position: 3 },
        { id: "g5", name: "Planned", monitorIds: ["f"], position: 4 },
      ],
    };
    const layout = layoutGroups(page);
    expect(layout.items.map((item) => (item.type === "group" ? item.status : null))).toEqual([
      "operational",
      "degraded",
      "partial_outage",
      "major_outage",
      "maintenance",
    ]);
  });
});
