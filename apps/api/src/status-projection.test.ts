import { describe, expect, it } from "vitest";
import {
  applyMonitorNameOverrides,
  buildMonitorOverrideMap,
  deriveGroupStatus,
  effectiveMonitorName,
  normalizeOverrideText,
} from "./status-projection";

describe("monitor override projection", () => {
  const rows = [
    { monitorId: "m1", displayName: "  Public API  ", description: "  Customer API  " },
    { monitorId: "m2", displayName: "   ", description: null },
  ];

  it("normalizes overrides and builds a lookup map", () => {
    expect(normalizeOverrideText("  x  ")).toBe("x");
    expect(normalizeOverrideText("   ")).toBeNull();
    expect(normalizeOverrideText(undefined)).toBeNull();
    const map = buildMonitorOverrideMap(rows);
    expect(map.get("m1")).toEqual({ displayName: "Public API", description: "Customer API" });
    expect(map.get("m2")).toEqual({ displayName: null, description: null });
  });

  it("keeps the override map from overriding when blank and falls back to monitor name", () => {
    const map = buildMonitorOverrideMap(rows);
    expect(effectiveMonitorName("m1", "site", map)).toBe("Public API");
    expect(effectiveMonitorName("m2", "site", map)).toBe("site");
    expect(effectiveMonitorName("missing", "site", map)).toBe("site");
  });

  it("rewrites incident monitor names without mutating other fields", () => {
    const map = buildMonitorOverrideMap(rows);
    const incidents = [
      { id: "i1", monitorId: "m1", monitorName: "site", message: "down" },
      { id: "i2", monitorId: "m2", monitorName: "site", message: "down" },
    ];
    expect(applyMonitorNameOverrides(incidents, map)).toEqual([
      { id: "i1", monitorId: "m1", monitorName: "Public API", message: "down" },
      { id: "i2", monitorId: "m2", monitorName: "site", message: "down" },
    ]);
  });
});

describe("deriveGroupStatus (API projection)", () => {
  it("matches the public statuspage aggregation", () => {
    expect(deriveGroupStatus([])).toBe("operational");
    expect(deriveGroupStatus([{ status: "up" }])).toBe("operational");
    expect(deriveGroupStatus([{ status: "up" }, { status: "down" }])).toBe("partial_outage");
    expect(deriveGroupStatus([{ status: "down" }, { status: "down" }])).toBe("major_outage");
    expect(deriveGroupStatus([{ status: "up" }, { status: "pending" }])).toBe("degraded");
    expect(deriveGroupStatus([{ status: "up" }, { status: "degraded" }])).toBe("degraded");
    expect(deriveGroupStatus([{ status: "up" }, { status: "down", isInMaintenance: true }])).toBe(
      "maintenance",
    );
    expect(deriveGroupStatus([{ status: "down" }, { status: "maintenance" }])).toBe(
      "partial_outage",
    );
  });
});
