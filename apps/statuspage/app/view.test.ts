import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ notFound: vi.fn() }));

import { PostmortemArticle } from "./postmortem-view";
import {
  StatusPageView,
  effectiveMonitorDescription,
  effectiveMonitorName,
  feedUrlFor,
  rootFeedUrl,
  type PublicPage,
  type PublicHistory,
  type PublicPostmortem,
} from "./view";

afterEach(() => {
  vi.unstubAllEnvs();
});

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
    expect(html).toContain("spt-classic-banner--degraded");
    expect(html).toContain("Some systems are experiencing degraded performance");
    // monitor row + component group badges
    expect(html).toContain("spt-badge--degraded");
    expect(html).toContain(">degraded<");
    expect(html).toContain(">degraded</span>");
    // slow recent check bar is amber but still availability OK in the uptime label
    expect(html).toContain("spt-bar--degraded");
    expect(html).toContain("100% uptime (24h)");
    // 90-day daily bars remain availability-based (both monitors 100%)
    expect(html).toContain("spt-classic-bars90");
    expect(html).toContain("spt-bar--ok");
    // performance incident is labelled and its message shown
    expect(html).toContain("performance");
    expect(html).toContain("1200 ms exceeded the 500 ms threshold");
  });

  it("keeps the down banner ahead of degraded when any monitor is down", async () => {
    const p = page();
    p.monitors[1]!.status = "down";
    const html = renderToStaticMarkup(await StatusPageView({ page: p, history: history() }));
    expect(html).toContain("spt-classic-banner--down");
    expect(html).toContain("Some systems are experiencing issues");
    expect(html).not.toContain("spt-classic-banner--degraded");
  });

  it("hides a degraded monitor behind maintenance when it is in an active window", async () => {
    const p = page();
    p.monitors[0]!.isInMaintenance = true;
    p.monitors[1]!.status = "up";
    const html = renderToStaticMarkup(await StatusPageView({ page: p, history: history() }));
    expect(html).toContain("spt-classic-banner--maintenance");
    expect(html).toContain("spt-badge--maintenance");
    expect(html).not.toContain("spt-classic-banner--degraded");
  });
});

const PAGE: PublicPage = {
  slug: "acme",
  name: "Acme Status",
  logoUrl: null,
  accentColor: null,
  backgroundColor: null,
  announcement: null,
  showUpcomingMaintenance: false,
  autoAnnounceMaintenance: true,
  monitors: [
    {
      id: "m1",
      name: "API",
      status: "up",
      uptime24h: 100,
      lastCheckedAt: null,
      recentChecks: [],
    },
  ],
  groups: [],
};

const HISTORY: PublicHistory = {
  monitors: [],
  maintenance: [
    {
      id: "n1",
      windowId: "w1",
      name: "Database upgrade",
      startsAt: "2026-12-10T02:00:00.000Z",
      endsAt: "2026-12-10T03:00:00.000Z",
      announcedAt: "2026-12-10T02:00:05.000Z",
      resolvedAt: "2026-12-10T03:00:06.000Z",
      status: "completed",
    },
    {
      id: "n2",
      windowId: "w2",
      name: "Network maintenance",
      startsAt: "2026-12-11T02:00:00.000Z",
      endsAt: "2026-12-11T03:00:00.000Z",
      announcedAt: "2026-12-11T02:00:05.000Z",
      resolvedAt: null,
      status: "active",
    },
  ],
  incidents: {
    items: [
      {
        id: "i1",
        monitorId: "m1",
        monitorName: "API",
        message: "HTTP 503",
        startedAt: "2026-12-01T08:00:00.000Z",
        resolvedAt: "2026-12-01T09:00:00.000Z",
        rootCause: "Bad config rollout",
        postmortemPublishedAt: "2026-12-01T10:00:00.000Z",
        updates: [
          {
            status: "resolved",
            message: "Back to normal",
            createdAt: "2026-12-01T09:00:00.000Z",
            authorName: "Ada",
          },
        ],
      },
      {
        id: "i2",
        monitorId: "m1",
        monitorName: "API",
        message: "Private postmortem incident",
        startedAt: "2026-11-20T08:00:00.000Z",
        resolvedAt: "2026-11-20T09:00:00.000Z",
        rootCause: null,
        postmortemPublishedAt: null,
        updates: [],
      },
    ],
    page: 1,
    pageSize: 10,
    hasMore: false,
  },
};

describe("StatusPageView public history", () => {
  it("renders root cause and links to the dedicated postmortem page instead of inlining the body", async () => {
    const el = await StatusPageView({ page: PAGE, history: HISTORY });
    const html = renderToStaticMarkup(el);
    expect(html).toContain("Root cause");
    expect(html).toContain("Bad config rollout");
    expect(html).toContain("spt-postmortem-link");
    expect(html).toContain('href="/acme/postmortems/i1"');
    expect(html).toContain("Read the postmortem");
    // The postmortem body is not inlined in incident entries.
    expect(html).not.toContain("spt-postmortem-body");
    expect(html).not.toContain("spt-markdown");
    expect(html).toContain("resolved");
    expect(html).toContain("Back to normal");
  });

  it("does not link to a postmortem when it is private/absent", async () => {
    const el = await StatusPageView({ page: PAGE, history: HISTORY });
    const html = renderToStaticMarkup(el);
    expect(html).not.toContain("/acme/postmortems/i2");
    expect(html.match(/Read the postmortem/g)).toHaveLength(1);
  });

  it("uses the custom-domain path prefix when basePath is empty", async () => {
    const el = await StatusPageView({ page: PAGE, history: HISTORY, basePath: "" });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('href="/postmortems/i1"');
    expect(html).not.toContain('href="/acme/postmortems/i1"');
  });

  it("renders maintenance notices in the history timeline with active/completed states", async () => {
    const el = await StatusPageView({ page: PAGE, history: HISTORY });
    const html = renderToStaticMarkup(el);
    expect(html).toContain("Incident &amp; maintenance history");
    expect(html).toContain("Database upgrade");
    expect(html).toContain("completed");
    expect(html).toContain("Network maintenance");
    expect(html).toContain("maintenance");
    expect(html).toContain("Scheduled maintenance");
    expect(html).toContain("2026-12-10 02:00 → 03:00 UTC");
  });

  it("omits maintenance notices when the API returns none", async () => {
    const el = await StatusPageView({ page: PAGE, history: { ...HISTORY, maintenance: [] } });
    const html = renderToStaticMarkup(el);
    expect(html).not.toContain("Scheduled maintenance");
    expect(html).toContain("Bad config rollout");
  });

  it("renders an empty-state message when there are no incidents or notices", async () => {
    const el = await StatusPageView({
      page: PAGE,
      history: {
        monitors: [],
        maintenance: [],
        incidents: { items: [], page: 1, pageSize: 10, hasMore: false },
      },
    });
    const html = renderToStaticMarkup(el);
    expect(html).toContain("No incidents or maintenance recorded.");
  });
});

const POSTMORTEM: PublicPostmortem = {
  slug: "acme",
  pageName: "Acme Status",
  logoUrl: null,
  accentColor: "#12876a",
  backgroundColor: null,
  incidentId: "i1",
  monitorId: "m1",
  monitorName: "API",
  message: "HTTP 503",
  rootCause: "Bad config rollout",
  startedAt: "2026-12-01T08:00:00.000Z",
  resolvedAt: "2026-12-01T09:00:00.000Z",
  postmortemPublishedAt: "2026-12-01T10:00:00.000Z",
  postmortem:
    "## Timeline\n\n- **08:00** detected <script>alert(1)</script>\n\n[runbook](https://example.com/runbook)\n\n[bad](javascript:alert(1))",
};

describe("PostmortemArticle public content page", () => {
  it("renders the postmortem markdown safely with incident context and a back link", () => {
    const html = renderToStaticMarkup(
      createElement(PostmortemArticle, { postmortem: POSTMORTEM, backHref: "/acme" }),
    );
    expect(html).toContain("Acme Status");
    expect(html).toContain("API postmortem");
    expect(html).toContain("HTTP 503");
    expect(html).toContain("Bad config rollout");
    expect(html).toContain("<h4>Timeline</h4>");
    expect(html).toContain("<strong>08:00</strong>");
    expect(html).toContain('href="https://example.com/runbook"');
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="/acme"');
    expect(html).toContain("Back to status page");
  });

  it("renders custom-domain back links", () => {
    const html = renderToStaticMarkup(
      createElement(PostmortemArticle, { postmortem: POSTMORTEM, backHref: "/" }),
    );
    expect(html).toContain('href="/"');
  });
});


function overridePage(overrides: Partial<PublicPage> = {}): PublicPage {
  return {
    slug: "acme",
    name: "Acme Status",
    logoUrl: null,
    accentColor: null,
    backgroundColor: null,
    monitors: [
      {
        id: "m1",
        name: "API health",
        displayName: "Public API",
        description: "REST API for partners",
        status: "up",
        groupId: "g1",
        position: 0,
        uptime24h: 100,
        lastCheckedAt: "2026-12-02T10:00:00.000Z",
        recentChecks: [{ ok: true, checkedAt: "2026-12-02T10:00:00.000Z" }],
      },
      {
        id: "m2",
        name: "Database",
        displayName: "  ",
        description: "   ",
        status: "down",
        groupId: "g1",
        position: 1,
        uptime24h: 50,
        lastCheckedAt: "2026-12-02T10:00:00.000Z",
        recentChecks: [],
      },
      {
        id: "m3",
        name: "Worker",
        status: "down",
        groupId: "g2",
        position: 2,
        uptime24h: null,
        lastCheckedAt: null,
        recentChecks: [],
      },
    ],
    groups: [
      { id: "g1", name: "Core", monitorIds: ["m1", "m2"], position: 0 },
      { id: "g2", name: "Jobs", monitorIds: ["m3"], position: 1 },
    ],
    ...overrides,
  };
}

function overrideHistory(): PublicHistory {
  return {
    monitors: [],
    maintenance: [],
    incidents: {
      items: [
        {
          id: "i1",
          monitorId: "m1",
          monitorName: "API health",
          kind: "availability",
          message: "503",
          startedAt: "2026-12-01T08:00:00.000Z",
          resolvedAt: "2026-12-01T09:00:00.000Z",
          rootCause: null,
          postmortemPublishedAt: null,
          updates: [],
        },
      ],
      page: 1,
      pageSize: 10,
      hasMore: false,
    },
  };
}

describe("effective monitor overrides", () => {
  it("prefers trimmed display name and description overrides", () => {
    expect(effectiveMonitorName({ name: "API", displayName: "  Public API  " })).toBe("Public API");
    expect(effectiveMonitorName({ name: "API", displayName: "   " })).toBe("API");
    expect(effectiveMonitorName({ name: "API", displayName: null })).toBe("API");
    expect(effectiveMonitorDescription({ description: "  Core API  " })).toBe("Core API");
    expect(effectiveMonitorDescription({ description: "   " })).toBeNull();
  });
});

describe("StatusPageView overrides and feeds", () => {
  it("renders displayName/description overrides with fallback, group labels and feed links", async () => {
    const el = await StatusPageView({ page: overridePage(), history: overrideHistory() });
    const html = renderToStaticMarkup(el);
    expect(html).toContain("Public API");
    expect(html).toContain("REST API for partners");
    expect(html).not.toContain(">API health<"); // overridden in monitor + incident rows
    expect(html).toContain("Database"); // blank displayName falls back to monitor name
    expect(html).toContain("partial outage");
    expect(html).toContain("major outage");
    expect(html).toContain("Some systems are experiencing issues");
    expect(html).toContain('href="/acme/feed.xml"');
    expect(html).toContain('href="/acme/atom.xml"');
  });

  it("renders custom-domain root feed links with an empty basePath", async () => {
    const el = await StatusPageView({
      page: overridePage({ monitors: [], groups: [] }),
      basePath: "",
    });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('href="/feed.xml"');
    expect(html).toContain('href="/atom.xml"');
    expect(html).toContain("All systems operational");
  });

  it("shows maintenance and degraded banners and badges", async () => {
    const maintenance = overridePage({
      monitors: [
        {
          id: "m1",
          name: "API",
          status: "down",
          isInMaintenance: true,
          uptime24h: null,
          lastCheckedAt: null,
          recentChecks: [],
        },
      ],
      groups: [{ id: "g1", name: "Core", monitorIds: ["m1"], position: 0 }],
    });
    const maintenanceHtml = renderToStaticMarkup(await StatusPageView({ page: maintenance }));
    expect(maintenanceHtml).toContain("Maintenance in progress");
    expect(maintenanceHtml).toContain("maintenance");

    const degraded = overridePage({
      monitors: [
        {
          id: "m1",
          name: "API",
          status: "degraded",
          uptime24h: null,
          lastCheckedAt: null,
          recentChecks: [],
        },
      ],
      groups: [],
    });
    const degradedHtml = renderToStaticMarkup(await StatusPageView({ page: degraded }));
    expect(degradedHtml).toContain("Some systems are experiencing degraded performance");
    expect(degradedHtml).toContain("spt-classic-banner--degraded");
  });
});

describe("feed URL helpers", () => {
  it("builds relative and absolute RSS/Atom URLs", () => {
    expect(feedUrlFor("acme")).toBe("/acme/feed.xml");
    expect(feedUrlFor("acme", "atom")).toBe("/acme/atom.xml");
    expect(rootFeedUrl()).toBe("/feed.xml");
    expect(rootFeedUrl("atom")).toBe("/atom.xml");
    vi.stubEnv("STATUSPAGE_PUBLIC_URL", "https://status.example.com/");
    expect(feedUrlFor("acme", "atom")).toBe("https://status.example.com/acme/atom.xml");
    expect(rootFeedUrl("atom")).toBe("https://status.example.com/atom.xml");
  });
});
