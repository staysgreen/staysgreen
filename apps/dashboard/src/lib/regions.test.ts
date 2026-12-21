import { describe, expect, it } from "vitest";
import {
  formatRegionLastCheck,
  formatRegionResponseTime,
  normalizeMinFailedRegions,
  regionDetailLine,
  regionHealth,
  regionHealthDotClass,
  regionHealthLabel,
  regionHealthTextClass,
  regionsSummaryLabel,
  shouldShowRegionalPanel,
  summarizeRegions,
} from "./regions";

describe("regionHealth", () => {
  it("maps status and lets staleness override stored status", () => {
    expect(regionHealth({ status: "up", stale: false })).toBe("up");
    expect(regionHealth({ status: "down", stale: false })).toBe("down");
    expect(regionHealth({ status: "pending", stale: false })).toBe("pending");
    expect(regionHealth({ status: "degraded", stale: false })).toBe("degraded");
    expect(regionHealth({ status: "down", stale: true })).toBe("stale");
    expect(regionHealth({ status: "degraded", stale: true })).toBe("stale");
    expect(regionHealth({ status: "up", stale: true })).toBe("stale");
  });

  it("provides labels and color classes for every health bucket", () => {
    for (const health of ["up", "degraded", "down", "pending", "stale"] as const) {
      expect(regionHealthLabel(health)).toBe(health);
      expect(regionHealthDotClass(health)).toMatch(/^bg-/);
      expect(regionHealthTextClass(health)).toMatch(/^text-/);
    }
    expect(regionHealthDotClass("degraded")).toBe("bg-degraded");
    expect(regionHealthDotClass("stale")).toBe("bg-paused");
  });
});

describe("formatRegionResponseTime", () => {
  it("formats finite values and degrades for missing/invalid ones", () => {
    expect(formatRegionResponseTime(0)).toBe("0 ms");
    expect(formatRegionResponseTime(42)).toBe("42 ms");
    expect(formatRegionResponseTime(42.6)).toBe("43 ms");
    expect(formatRegionResponseTime(null)).toBe("–");
    expect(formatRegionResponseTime(undefined)).toBe("–");
    expect(formatRegionResponseTime(Number.NaN)).toBe("–");
  });
});

describe("formatRegionLastCheck", () => {
  const now = new Date("2026-06-01T12:00:00.000Z");

  it("formats relative ages across all buckets", () => {
    expect(formatRegionLastCheck("2026-06-01T11:59:58.000Z", now)).toBe("just now");
    expect(formatRegionLastCheck("2026-06-01T11:59:30.000Z", now)).toBe("30s ago");
    expect(formatRegionLastCheck("2026-06-01T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatRegionLastCheck("2026-06-01T10:00:00.000Z", now)).toBe("2h ago");
    expect(formatRegionLastCheck("2026-05-30T12:00:00.000Z", now)).toBe("2d ago");
  });

  it("handles missing, future and invalid timestamps", () => {
    expect(formatRegionLastCheck(null, now)).toBe("never");
    expect(formatRegionLastCheck(undefined, now)).toBe("never");
    expect(formatRegionLastCheck("not-a-date", now)).toBe("unknown");
    expect(formatRegionLastCheck("2026-06-01T12:05:00.000Z", now)).toBe("just now");
  });
});

describe("summarizeRegions / regionsSummaryLabel", () => {
  it("counts effective health buckets", () => {
    const summary = summarizeRegions([
      { status: "up", stale: false },
      { status: "up", stale: false },
      { status: "down", stale: false },
      { status: "down", stale: true },
      { status: "pending", stale: false },
      { status: "degraded", stale: false },
    ]);
    expect(summary).toEqual({ total: 6, up: 2, degraded: 1, down: 1, pending: 1, stale: 1 });
    expect(regionsSummaryLabel(summary)).toBe("2 up · 1 degraded · 1 down · 1 pending · 1 stale");
  });

  it("omits zero buckets and handles empty lists", () => {
    expect(
      regionsSummaryLabel(summarizeRegions([{ status: "up", stale: false }])),
    ).toBe("1 up");
    expect(regionsSummaryLabel(summarizeRegions([]))).toBe("No regions reporting");
  });
});

describe("shouldShowRegionalPanel", () => {
  it("shows for regional data or multi-region requirement", () => {
    expect(shouldShowRegionalPanel(1, 0)).toBe(false);
    expect(shouldShowRegionalPanel(1, 1)).toBe(true);
    expect(shouldShowRegionalPanel(2, 0)).toBe(true);
    expect(shouldShowRegionalPanel(3, 2)).toBe(true);
  });
});

describe("normalizeMinFailedRegions", () => {
  it("clamps to 1..10 and truncates/degrades invalid input", () => {
    expect(normalizeMinFailedRegions("2")).toBe(2);
    expect(normalizeMinFailedRegions("0")).toBe(1);
    expect(normalizeMinFailedRegions("99")).toBe(10);
    expect(normalizeMinFailedRegions("2.9")).toBe(2);
    expect(normalizeMinFailedRegions("")).toBe(1);
    expect(normalizeMinFailedRegions("abc")).toBe(1);
    expect(normalizeMinFailedRegions(null)).toBe(1);
    expect(normalizeMinFailedRegions(3)).toBe(3);
  });
});

describe("regionDetailLine", () => {
  it("combines failures and error, hiding error for stale rows", () => {
    expect(
      regionDetailLine({
        consecutiveFailures: 2,
        lastError: "HTTP 500",
        status: "down",
        stale: false,
      }),
    ).toBe("2 consecutive failures · HTTP 500");
    expect(
      regionDetailLine({
        consecutiveFailures: 1,
        lastError: null,
        status: "down",
        stale: false,
      }),
    ).toBe("1 consecutive failure");
    expect(
      regionDetailLine({
        consecutiveFailures: 0,
        lastError: "old error",
        status: "up",
        stale: false,
      }),
    ).toBeNull();
    expect(
      regionDetailLine({
        consecutiveFailures: 3,
        lastError: "old error",
        status: "down",
        stale: true,
      }),
    ).toBe("3 consecutive failures");
  });
});
