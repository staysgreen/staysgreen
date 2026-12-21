import { describe, expect, it } from "vitest";
import { deriveGroupStatus, groupStatusClass, layoutGroups } from "./groups";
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

  it("is down when any member is down", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "down")])).toBe("down");
  });

  it("is degraded when members are pending/paused but none down", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "pending")])).toBe("degraded");
  });

  it("is degraded when any member has status degraded, but down still wins", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "degraded")])).toBe("degraded");
    expect(deriveGroupStatus([monitor("a", "degraded"), monitor("b", "down")])).toBe("down");
  });

  it("counts a degraded monitor inside maintenance as silenced/up", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "degraded", true)])).toBe("operational");
  });

  it("counts maintenance members as up (silenced, not failing)", () => {
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "down", true)])).toBe("operational");
    expect(deriveGroupStatus([monitor("a", "down", true), monitor("b", "pending")])).toBe("degraded");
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
    expect(group.status).toBe("down");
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
      monitors: [{ ...monitor("m1", "up"), position: 0 }, { ...monitor("m2", "up"), position: 2 }],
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
    expect(layout.items.map((item) => (item.type === "monitor" ? item.monitor.id : null))).toEqual(["m1", "m2"]);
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
      monitors: [monitor("a", "up"), monitor("b", "pending"), monitor("c", "down")],
      groups: [
        { id: "g1", name: "All good", monitorIds: ["a"], position: 0 },
        { id: "g2", name: "Wobbly", monitorIds: ["b"], position: 1 },
        { id: "g3", name: "Broken", monitorIds: ["c"], position: 2 },
      ],
    };
    const layout = layoutGroups(page);
    expect(layout.items.map((item) => (item.type === "group" ? item.status : null))).toEqual([
      "operational",
      "degraded",
      "down",
    ]);
  });
});

describe("groupStatusClass", () => {
  it("maps statuses to sp-badge classes", () => {
    expect(groupStatusClass("operational")).toBe("sp-ok");
    expect(groupStatusClass("degraded")).toBe("sp-degraded");
    expect(groupStatusClass("down")).toBe("sp-down");
  });
});
