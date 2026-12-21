import { describe, expect, it } from "vitest";
import { loadProbeIdentity, PROBE_REGION_PATTERN } from "./probe";

describe("loadProbeIdentity", () => {
  it("returns legacy mode (region null) when neither env var is set", () => {
    expect(loadProbeIdentity({}, "worker-1")).toEqual({ region: null, probeId: "worker-1" });
  });

  it("treats blank values as unset (legacy mode)", () => {
    expect(loadProbeIdentity({ PROBE_REGION: "  ", PROBE_ID: "" }, "worker-1")).toEqual({
      region: null,
      probeId: "worker-1",
    });
  });

  it("normalizes PROBE_REGION to a trimmed lowercase region", () => {
    expect(loadProbeIdentity({ PROBE_REGION: "  EU-West  " }, "h")).toEqual({
      region: "eu-west",
      probeId: "h",
    });
  });

  it("uses PROBE_ID as the region fallback when PROBE_REGION is unset", () => {
    expect(loadProbeIdentity({ PROBE_ID: "US-East-1" }, "h")).toEqual({
      region: "us-east-1",
      probeId: "US-East-1",
    });
  });

  it("keeps PROBE_ID as the descriptive probe label independently", () => {
    expect(loadProbeIdentity({ PROBE_REGION: "eu-west", PROBE_ID: "worker-7" }, "h")).toEqual({
      region: "eu-west",
      probeId: "worker-7",
    });
  });

  it("accepts the documented region characters and length boundary", () => {
    expect(PROBE_REGION_PATTERN.test("a")).toBe(true);
    expect(PROBE_REGION_PATTERN.test("eu-west_1.site")).toBe(true);
    expect(PROBE_REGION_PATTERN.test("a".repeat(64))).toBe(true);
    expect(loadProbeIdentity({ PROBE_REGION: "a".repeat(64) }, "h").region).toBe("a".repeat(64));
  });

  it("rejects invalid region names with a clear error", () => {
    for (const bad of ["eu west", "-leading", "eu/west", "a".repeat(65), "eu@west"]) {
      expect(() => loadProbeIdentity({ PROBE_REGION: bad }, "h")).toThrow(/Invalid PROBE_REGION/);
    }
  });
});
