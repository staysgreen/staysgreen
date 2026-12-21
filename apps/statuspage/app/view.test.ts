import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ notFound: vi.fn() }));

import { StatusPageView, type PublicPage, type PublicHistory } from "./view";

function page(overrides: Partial<PublicPage> = {}): PublicPage {
  return {
    slug: "acme",
    name: "Acme Status",
    logoUrl: null,
    accentColor: null,
    backgroundColor: null,
    monitors: [
      {
        id: "m1",
        name: "API",
        status: "degraded",
        groupId: "g1",
        position: 0,
        uptime24h: 100,
        lastCheckedAt: "2026-12-01T10:00:00.000Z",
        recentChecks: [
          { ok: true, slow: true, checkedAt: "2026-12-01T10:00:00.000Z" },
          { ok: true, slow: false, checkedAt: "2026-12-01T09:59:00.000Z" },
          { ok: false, slow: false, checkedAt: "2026-12-01T09:58:00.000Z" },
        ],
      },
      {
        id: "m2",
        name: "CDN",
        status: "up",
        groupId: null,
        position: 1,
        uptime24h: 100,
        lastCheckedAt: "2026-12-01T10:00:00.000Z",
        recentChecks: [{ ok: true, checkedAt: "2026-12-01T10:00:00.000Z" }],
      },
    ],
    groups: [{ id: "g1", name: "Core", monitorIds: ["m1"], position: 0 }],
    ...overrides,
  };
}

function history(): PublicHistory {
  return {
    monitors: [
      {
        id: "m1",
        name: "API",
        uptime90d: 100,
        daily: [{ date: "2026-12-01T00:00:00.000Z", uptime: 100 }],
      },
      {
        id: "m2",
        name: "CDN",
        uptime90d: 100,
        daily: [{ date: "2026-12-01T00:00:00.000Z", uptime: 100 }],
      },
    ],
    incidents: {
      items: [
        {
          id: "i1",
          monitorId: "m1",
          monitorName: "API",
          kind: "performance",
          message: "Response time 1200 ms exceeded the 500 ms threshold",
          startedAt: "2026-12-01T09:00:00.000Z",
          resolvedAt: null,
          updates: [],
        },
      ],
      page: 1,
      pageSize: 10,
      hasMore: false,
    },
  };
}

describe("StatusPageView — degraded rendering", () => {
  it("shows a degraded banner, degraded row/group badges and slow check bar", async () => {
    const html = renderToStaticMarkup(await StatusPageView({ page: page(), history: history() }));
    expect(html).toContain("sp-banner-degraded");
    expect(html).toContain("Some systems are experiencing degraded performance");
    // monitor row + component group badges
    expect(html).toContain("sp-badge sp-degraded");
    expect(html).toContain(">degraded<");
    expect(html).toContain(">degraded</span>");
    // slow recent check bar is amber but still availability OK in the uptime label
    expect(html).toContain("sp-bar sp-degraded");
    expect(html).toContain("100% uptime (24h)");
    // 90-day daily bars remain availability-based (both monitors 100%)
    expect(html).toContain("sp-bars sp-bars90");
    expect(html).toContain("sp-bar sp-ok");
    // performance incident is labelled and its message shown
    expect(html).toContain("performance");
    expect(html).toContain("1200 ms exceeded the 500 ms threshold");
  });

  it("keeps the down banner ahead of degraded when any monitor is down", async () => {
    const p = page();
    p.monitors[1]!.status = "down";
    const html = renderToStaticMarkup(await StatusPageView({ page: p, history: history() }));
    expect(html).toContain("sp-banner-down");
    expect(html).toContain("Some systems are experiencing issues");
    expect(html).not.toContain("sp-banner-degraded");
  });

  it("hides a degraded monitor behind maintenance when it is in an active window", async () => {
    const p = page();
    p.monitors[0]!.isInMaintenance = true;
    p.monitors[1]!.status = "up";
    const html = renderToStaticMarkup(await StatusPageView({ page: p, history: history() }));
    expect(html).toContain("sp-banner-maintenance");
    expect(html).toContain("sp-badge sp-maintenance");
    expect(html).not.toContain("sp-banner-degraded");
  });
});
