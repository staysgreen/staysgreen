import { describe, expect, it } from "vitest";
import {
  buildStatusPageThemeProps,
  buildThemeTimeline,
  checkTone,
  effectiveMonitorDescription,
  effectiveMonitorName,
  dayBucketTone,
  deriveGroupStatus,
  effectiveMonitorStatus,
  groupStatusLabel,
  maintenanceNoticeCompleted,
  formatDuration,
  formatUtcDateTime,
  formatUtcTime,
  formatUtcWindow,
  groupStatusClass,
  incidentUpdateTone,
  layoutGroups,
  readableInk,
  statusCode,
  statusLabel,
  summarizeStatusPage,
  themeStyle,
  uptime24hText,
  uptime90dText,
} from "./data";
import { createSampleMaintenanceNotices, createSampleThemeProps } from "./fixtures";
import type { ThemeMonitor } from "./types";

function monitor(id: string, status: string, isInMaintenance = false): ThemeMonitor {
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

describe("layoutGroups", () => {
  it("falls back to groups-first when positions collide", () => {
    const layout = layoutGroups({
      monitors: [
        { ...monitor("m1", "up"), position: 0 },
        { ...monitor("m2", "down"), position: 1 },
        { ...monitor("m3", "up"), position: 2 },
      ],
      groups: [{ id: "g1", name: "Infra", monitorIds: ["m2", "m1"], position: 0 }],
    });
    expect(layout.items).toHaveLength(2);
    const [group, loose] = layout.items;
    if (group?.type !== "group" || loose?.type !== "monitor") throw new Error("unexpected layout");
    expect(group.group.name).toBe("Infra");
    expect(group.group.status).toBe("partial_outage");
    expect(group.group.monitors.map((m) => m.id)).toEqual(["m2", "m1"]);
    expect(loose.monitor.id).toBe("m3");
  });

  it("interleaves groups and loose monitors by shared position", () => {
    const layout = layoutGroups({
      monitors: [
        { ...monitor("m1", "up"), position: 1 },
        { ...monitor("m2", "up"), position: 3 },
        { ...monitor("m3", "down"), position: 4 },
      ],
      groups: [{ id: "g1", name: "Infra", monitorIds: ["m2", "m3"], position: 2 }],
    });
    expect(
      layout.items.map((item) => (item.type === "group" ? `group:${item.group.name}` : item.monitor.id)),
    ).toEqual(["m1", "group:Infra"]);
  });

  it("honours an explicit editor order and appends missing items", () => {
    const layout = layoutGroups({
      monitors: [
        { ...monitor("m1", "up"), groupId: "g1" },
        { ...monitor("m2", "up"), groupId: null },
        { ...monitor("m3", "up"), groupId: "g1" },
      ],
      groups: [{ id: "g1", name: "Infra", monitorIds: ["m1", "m3"] }],
      order: ["m2", "g1"],
    });
    expect(
      layout.items.map((item) => (item.type === "group" ? `group:${item.group.id}` : item.monitor.id)),
    ).toEqual(["m2", "group:g1"]);
  });

  it("keeps stale grouped monitors loose", () => {
    const layout = layoutGroups({
      monitors: [{ ...monitor("m1", "up"), position: 1 }],
      groups: [{ id: "g1", name: "Infra", monitorIds: [], position: 0 }],
    });
    const [group, loose] = layout.items;
    if (group?.type !== "group" || loose?.type !== "monitor") throw new Error("unexpected layout");
    expect(group.group.monitors).toEqual([]);
    expect(loose.monitor.id).toBe("m1");
  });
});

describe("status helpers", () => {
  it("derives group statuses with maintenance counted as up", () => {
    expect(deriveGroupStatus([])).toBe("operational");
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "down", true)])).toBe("maintenance");
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "pending")])).toBe("degraded");
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "down")])).toBe("partial_outage");
    expect(deriveGroupStatus([monitor("a", "down"), monitor("b", "down")])).toBe("major_outage");
    expect(deriveGroupStatus([monitor("a", "down"), monitor("b", "down", true)])).toBe("partial_outage");
    expect(deriveGroupStatus([monitor("a", "degraded"), monitor("b", "down", true)])).toBe("degraded");
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "degraded")])).toBe("degraded");
    expect(deriveGroupStatus([monitor("a", "maintenance")])).toBe("maintenance");
    expect(deriveGroupStatus([monitor("a", "up"), monitor("b", "down")])).toBe("partial_outage");
    expect(groupStatusClass("operational")).toBe("sp-ok");
    expect(groupStatusClass("degraded")).toBe("sp-degraded");
    expect(groupStatusClass("partial_outage")).toBe("sp-partial");
    expect(groupStatusClass("major_outage")).toBe("sp-down");
    expect(groupStatusClass("maintenance")).toBe("sp-maintenance");
    expect(groupStatusLabel("major_outage")).toBe("major outage");
    expect(groupStatusLabel("partial_outage")).toBe("partial outage");
    expect(groupStatusLabel("maintenance")).toBe("maintenance");
  });

  it("resolves effective monitor status and labels", () => {
    expect(effectiveMonitorStatus(monitor("a", "down", true))).toBe("maintenance");
    expect(effectiveMonitorStatus(monitor("a", "paused"))).toBe("paused");
    expect(effectiveMonitorStatus(monitor("a", "degraded"))).toBe("degraded");
    expect(effectiveMonitorStatus(monitor("a", "maintenance"))).toBe("maintenance");
    expect(effectiveMonitorStatus(monitor("a", "weird"))).toBe("pending");
    expect(statusLabel("degraded")).toBe("Degraded");
    expect(statusLabel("up")).toBe("Operational");
    expect(statusCode("down")).toBe("DOWN");
    expect(statusCode("degraded")).toBe("DEGRADED");
    expect(statusCode("maintenance")).toBe("MAINT");
  });

  it("derives monitor names/descriptions and slow check tones", () => {
    expect(effectiveMonitorName({ name: "API", displayName: "  Public API  " })).toBe("Public API");
    expect(effectiveMonitorName({ name: "API", displayName: "   " })).toBe("API");
    expect(effectiveMonitorName({ name: "API", displayName: null })).toBe("API");
    expect(effectiveMonitorDescription({ description: " Core API " })).toBe("Core API");
    expect(effectiveMonitorDescription({ description: "  " })).toBeNull();
    expect(checkTone({ ok: true })).toBe("ok");
    expect(checkTone({ ok: true, slow: true })).toBe("degraded");
    expect(checkTone({ ok: false, slow: true })).toBe("fail");
  });

  it("maps incident update statuses to tones", () => {
    expect(incidentUpdateTone("investigating")).toBe("investigating");
    expect(incidentUpdateTone("resolved")).toBe("resolved");
    expect(incidentUpdateTone("unknown")).toBe("other");
  });

  it("summarizes overall status, counts and 90-day average", () => {
    const sample = createSampleThemeProps();
    const summary = summarizeStatusPage({ monitors: sample.monitors, incidents: sample.incidents });
    expect(summary.pageStatus).toBe("partial_outage");
    expect(summary.anyDown).toBe(true);
    expect(summary.anyMaintenance).toBe(true);
    expect(summary.tone).toBe("down");
    expect(summary.headline).toContain("experiencing issues");
    expect(summary.counts).toEqual({ total: 5, up: 1, down: 1, maintenance: 1, degraded: 2 });
    expect(summary.overall90d).toBe(99.55);
    expect(summary.incidentCount).toBe(3);

    const healthy = summarizeStatusPage({
      monitors: [{ ...monitor("a", "up"), history: { uptime90d: 100, daily: [] } }],
    });
    expect(healthy.tone).toBe("ok");
    expect(healthy.headline).toBe("All systems operational");
    expect(healthy.allOk).toBe(true);
    expect(healthy.overall90d).toBe(100);
  });

  it("summarizes degraded and maintenance states", () => {
    const degraded = summarizeStatusPage({
      monitors: [monitor("a", "up"), monitor("b", "degraded")],
    });
    expect(degraded.tone).toBe("degraded");
    expect(degraded.headline).toBe("Some systems are experiencing degraded performance");
    expect(degraded.allOk).toBe(false);

    const summary = summarizeStatusPage({
      monitors: [monitor("a", "up", true), monitor("b", "up")],
    });
    expect(summary.tone).toBe("maintenance");
    expect(summary.headline).toContain("Maintenance in progress");
  });

  it("builds a merged newest-first history timeline with maintenance notices", () => {
    const notices = createSampleMaintenanceNotices();
    const timeline = buildThemeTimeline(createSampleThemeProps().incidents, notices, 1);
    expect(timeline.some((entry) => entry.kind === "maintenance")).toBe(true);
    const times = timeline.map((entry) => entry.at);
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(maintenanceNoticeCompleted(notices[0]!)).toBe(true);
    expect(maintenanceNoticeCompleted(notices[1]!)).toBe(false);
    // maintenance notices only appear on page 1
    expect(buildThemeTimeline(createSampleThemeProps().incidents, notices, 2).every((e) => e.kind === "incident")).toBe(true);
  });
});

describe("formatting helpers", () => {
  it("formats durations compactly", () => {
    expect(formatDuration(12_000)).toBe("12s");
    expect(formatDuration(45 * 60_000)).toBe("45m");
    expect(formatDuration(2 * 3_600_000 + 15 * 60_000)).toBe("2h 15m");
    expect(formatDuration(3 * 86_400_000 + 4 * 3_600_000)).toBe("3d 4h");
  });

  it("formats maintenance windows on a fixed UTC clock", () => {
    expect(formatUtcWindow("2026-12-10T02:00:00.000Z", "2026-12-10T03:00:00.000Z")).toBe(
      "2026-12-10 02:00 → 03:00 UTC",
    );
    expect(formatUtcWindow("2026-12-14T22:00:00.000Z", "2026-12-15T00:00:00.000Z")).toBe(
      "2026-12-14 22:00 → 2026-12-15 00:00 UTC",
    );
  });

  it("formats UTC timestamps deterministically", () => {
    expect(formatUtcDateTime("2026-12-21T09:42:00.000Z")).toBe("2026-12-21 09:42 UTC");
    expect(formatUtcTime("2026-12-21T09:42:00.000Z")).toBe("09:42 UTC");
    expect(formatUtcDateTime("not-a-date")).toBe("not-a-date");
  });

  it("formats uptime labels and buckets", () => {
    expect(uptime24hText({ uptime24h: 99.9 })).toBe("99.9% uptime (24h)");
    expect(uptime24hText({ uptime24h: null })).toBe("no data yet");
    expect(uptime90dText({ uptime90d: 99.5, daily: [] })).toBe("99.5% uptime (90 days)");
    expect(uptime90dText(null)).toBe("no 90-day data yet");
    expect(dayBucketTone(null)).toBe("none");
    expect(dayBucketTone(100)).toBe("ok");
    expect(dayBucketTone(0)).toBe("fail");
    expect(dayBucketTone(98)).toBe("degraded");
  });

  it("picks readable ink and builds CSS custom props", () => {
    expect(readableInk("#000000")).toBe("#ffffff");
    expect(readableInk("#ffffff")).toBe("#0b1020");
    expect(readableInk("#1db584")).toBe("#0b1020");
    expect(readableInk("not-a-color")).toBeUndefined();
    expect(readableInk(null)).toBeUndefined();
    expect(themeStyle("#123456", "#0b0f19")).toEqual({
      "--spt-accent": "#123456",
      "--spt-accent-ink": "#ffffff",
      "--spt-bg": "#0b0f19",
    });
    expect(themeStyle(null, "  ")).toEqual({});
  });
});

describe("buildStatusPageThemeProps", () => {
  const page = {
    slug: "acme",
    name: "Acme Status",
    logoUrl: null,
    accentColor: "#123456",
    backgroundColor: "#0b0f19",
    announcement: "Hello",
    theme: "terminal",
    themeMode: "dark",
    showUpcomingMaintenance: true,
    upcomingMaintenance: [
      {
        windowId: "w1",
        name: "DB upgrade",
        startsAt: "2026-12-10T02:00:00.000Z",
        endsAt: "2026-12-10T03:00:00.000Z",
        recurrence: "weekly",
      },
    ],
    monitors: [
      {
        id: "m1",
        name: "API",
        status: "up",
        uptime24h: 100,
        lastCheckedAt: "2026-12-21T12:00:00.000Z",
        recentChecks: [],
      },
    ],
    groups: [{ id: "g1", name: "Core", monitorIds: ["m1"] }],
  };

  it("merges history, theme and mode onto theme props", () => {
    const props = buildStatusPageThemeProps(page, {
      monitors: [
        {
          id: "m1",
          name: "API",
          uptime90d: 99.9,
          daily: [{ date: "2026-12-21T00:00:00.000Z", uptime: 100 }],
        },
      ],
      incidents: { items: [], page: 1, pageSize: 10, hasMore: false },
    });
    expect(props.theme).toBe("terminal");
    expect(props.mode).toBe("dark");
    expect(props.monitors[0]?.history).toEqual({
      uptime90d: 99.9,
      daily: [{ date: "2026-12-21T00:00:00.000Z", uptime: 100 }],
    });
    expect(props.upcomingMaintenance).toHaveLength(1);
    expect(props.feedUrl).toBe("/acme/feed.xml");
    expect(props.atomUrl).toBe("/acme/atom.xml");
    expect(props.badgeUrl).toBe("/acme/badge.svg");
    expect(props.basePath).toBe("/acme");
    expect(props.incidents).not.toBeNull();
  });

  it("normalizes legacy payloads and hides upcoming maintenance when disabled", () => {
    const props = buildStatusPageThemeProps({
      ...page,
      theme: "unknown",
      themeMode: undefined,
      showUpcomingMaintenance: false,
    });
    expect(props.theme).toBe("classic");
    expect(props.mode).toBe("system");
    expect(props.upcomingMaintenance).toEqual([]);
    expect(props.maintenanceNotices).toEqual([]);
    expect(props.incidents).toBeNull();
    expect(props.monitors[0]?.history).toBeNull();
  });
});
