import { describe, expect, it } from "vitest";
import type { Monitor } from "@/lib/api";
import {
  buildCreateBrandingPatch,
  buildCreatePayload,
  buildInitialOrder,
  buildPreviewGroups,
  buildPreviewIncidents,
  buildPreviewMaintenanceNotices,
  buildPreviewMonitors,
  buildPreviewThemeProps,
  buildUpdatePayload,
  fallbackPreviewIncidents,
  flattenedOrder,
  moveTo,
  resolvePreviewMode,
  synthesizedChecks,
  synthesizedDaily,
  synthesizedHistory,
  type PublicHistory,
  type PublicPage,
} from "./editor-helpers";

function monitor(overrides: Partial<Monitor> & { id: string; name: string }): Monitor {
  return {
    type: "http",
    target: "https://example.com",
    port: null,
    intervalSeconds: 60,
    timeoutSeconds: 30,
    failureThreshold: 3,
    consecutiveFailures: 0,
    status: "up",
    slackWebhookUrl: null,
    telegramChatId: null,
    notifyEmail: null,
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
    keyword: null,
    invertKeyword: false,
    httpMethod: null,
    httpHeaders: null,
    httpBody: null,
    httpExpectedStatus: null,
    pushToken: null,
    lastPushedAt: null,
    graceSeconds: null,
    dnsRecordType: null,
    dnsExpectedValue: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Monitor;
}

const publicPage: PublicPage = {
  slug: "acme",
  name: "Acme",
  logoUrl: null,
  accentColor: null,
  backgroundColor: null,
  theme: "minimal",
  themeMode: "dark",
  monitors: [
    {
      id: "m1",
      name: "API",
      status: "up",
      groupId: "g1",
      uptime24h: 99.9,
      lastCheckedAt: "2026-12-21T12:00:00.000Z",
      recentChecks: [
        { ok: true, checkedAt: "2026-12-21T11:59:00.000Z" },
        { ok: false, checkedAt: "2026-12-21T12:00:00.000Z" },
      ],
    },
  ],
};

const publicHistory: PublicHistory = {
  monitors: [
    {
      id: "m1",
      name: "API",
      uptime90d: 99.8,
      daily: [{ date: "2026-12-21T00:00:00.000Z", uptime: 100 }],
    },
  ],
  incidents: {
    items: [
      {
        id: "inc1",
        monitorId: "m1",
        monitorName: "API",
        message: "Real incident",
        startedAt: "2026-12-20T10:00:00.000Z",
        resolvedAt: "2026-12-20T11:00:00.000Z",
        updates: [],
      },
    ],
    page: 1,
    pageSize: 10,
    hasMore: false,
  },
};

describe("preview fixtures", () => {
  it("synthesizes deterministic checks and 90-day history", () => {
    expect(synthesizedChecks("m1", "up")).toEqual(synthesizedChecks("m1", "up"));
    expect(synthesizedChecks("m1", "up")).toHaveLength(30);
    expect(synthesizedChecks("m1", "pending")).toEqual([]);
    expect(synthesizedChecks("m1", "paused")).toEqual([]);
    const downChecks = synthesizedChecks("m1", "down");
    expect(downChecks[downChecks.length - 1]).toBe(false);

    const daily = synthesizedDaily("m1", "up");
    expect(daily).toHaveLength(90);
    expect(daily[89]?.date).toBe("2026-12-21T00:00:00.000Z");
    expect(daily).toEqual(synthesizedDaily("m1", "up"));
    expect(synthesizedDaily("m1", "paused").every((d) => d.uptime === null)).toBe(true);
    expect(synthesizedHistory("m1", "up").uptime90d).not.toBeNull();
  });

  it("provides fallback incidents when no public history exists", () => {
    expect(fallbackPreviewIncidents().items.length).toBeGreaterThan(0);
    expect(buildPreviewIncidents(null).items.length).toBeGreaterThan(0);
    expect(buildPreviewIncidents(publicHistory)).toBe(publicHistory.incidents);
  });
});

describe("buildPreviewMonitors", () => {
  it("uses real public data/history when available and fixtures otherwise", () => {
    const monitors = [
      monitor({ id: "m1", name: "API" }),
      monitor({ id: "m2", name: "New monitor", status: "pending" }),
    ];
    const preview = buildPreviewMonitors({
      selected: ["m1", "m2"],
      monitors,
      assignments: { m1: "g1", m2: null },
      publicPage,
      publicHistory,
    });
    expect(preview).toHaveLength(2);
    expect(preview[0]).toMatchObject({
      id: "m1",
      name: "API",
      status: "up",
      groupId: "g1",
      uptime24h: 99.9,
      lastCheckedAt: "2026-12-21T12:00:00.000Z",
    });
    expect(preview[0]?.recentChecks).toHaveLength(2);
    expect(preview[0]?.history).toEqual({
      uptime90d: 99.8,
      daily: [{ date: "2026-12-21T00:00:00.000Z", uptime: 100 }],
    });
    expect(preview[1]).toMatchObject({ id: "m2", groupId: null, status: "pending", uptime24h: null });
    expect(preview[1]?.history?.daily).toHaveLength(90);
  });

  it("synthesizes history for real monitors when history endpoint is unavailable", () => {
    const preview = buildPreviewMonitors({
      selected: ["m1"],
      monitors: [monitor({ id: "m1", name: "API" })],
      assignments: {},
      publicPage,
      publicHistory: null,
    });
    expect(preview[0]?.status).toBe("up");
    expect(preview[0]?.history?.daily).toHaveLength(90);
  });

  it("drops selected ids that no longer exist", () => {
    const preview = buildPreviewMonitors({
      selected: ["ghost"],
      monitors: [],
      assignments: {},
    });
    expect(preview).toEqual([]);
  });

  it("applies live override drafts, slow checks and maintenance state", () => {
    const preview = buildPreviewMonitors({
      selected: ["m1"],
      monitors: [monitor({ id: "m1", name: "API" })],
      assignments: { m1: "g1" },
      publicPage: {
        ...publicPage,
        monitors: [
          {
            ...publicPage.monitors[0]!,
            status: "degraded",
            displayName: "Stored name",
            description: "Stored description",
            recentChecks: [{ ok: true, slow: true, checkedAt: "2026-12-21T12:00:00.000Z" }],
          },
        ],
      },
      publicHistory,
      overrides: { m1: { displayName: " Public API ", description: "  Edge API  " } },
    });
    expect(preview[0]).toMatchObject({
      displayName: "Public API",
      description: "Edge API",
      status: "degraded",
      groupId: "g1",
    });
    expect(preview[0]?.recentChecks[0]).toMatchObject({ ok: true, slow: true });
  });

  it("falls back to stored public overrides when no draft exists", () => {
    const preview = buildPreviewMonitors({
      selected: ["m1"],
      monitors: [monitor({ id: "m1", name: "API" })],
      assignments: {},
      publicPage: {
        ...publicPage,
        monitors: [{ ...publicPage.monitors[0]!, displayName: "Public API", description: null }],
      },
    });
    expect(preview[0]).toMatchObject({ displayName: "Public API", description: null });
  });
});

describe("preview maintenance notices", () => {
  it("uses real public maintenance notices and falls back to fixtures otherwise", () => {
    const real = [
      {
        id: "n1",
        windowId: "w1",
        name: "DB upgrade",
        startsAt: "2026-12-10T02:00:00.000Z",
        endsAt: "2026-12-10T03:00:00.000Z",
        announcedAt: "2026-12-10T02:00:05.000Z",
        resolvedAt: "2026-12-10T03:00:06.000Z",
        status: "completed" as const,
      },
    ];
    expect(buildPreviewMaintenanceNotices({ ...publicHistory, maintenance: real })).toEqual(real);
    expect(buildPreviewMaintenanceNotices({ ...publicHistory, maintenance: [] })).toEqual([]);
    expect(buildPreviewMaintenanceNotices(null).length).toBeGreaterThan(0);
  });
});

describe("preview theme props", () => {
  it("builds groups from assignments and passes theme/mode/incidents", () => {
    const groups = buildPreviewGroups(
      [
        { id: "g1", name: "Core" },
        { id: "g2", name: "Empty" },
      ],
      ["m1", "m2"],
      { m1: "g1", m2: "g1" },
    );
    expect(groups).toEqual([
      { id: "g1", name: "Core", monitorIds: ["m1", "m2"] },
      { id: "g2", name: "Empty", monitorIds: [] },
    ]);

    const props = buildPreviewThemeProps({
      name: "Acme",
      slug: "acme",
      logoUrl: null,
      accentColor: "#123456",
      backgroundColor: "",
      announcement: "Hi",
      showUpcomingMaintenance: true,
      upcomingMaintenance: [
        {
          windowId: "w1",
          name: "Maint",
          startsAt: "2026-12-10T02:00:00.000Z",
          endsAt: "2026-12-10T03:00:00.000Z",
          recurrence: "weekly",
        },
      ],
      monitors: [],
      groups,
      order: ["g1"],
      incidents: publicHistory.incidents,
      maintenanceNotices: [
        {
          id: "n1",
          windowId: "w1",
          name: "Maint notice",
          startsAt: "2026-12-10T02:00:00.000Z",
          endsAt: "2026-12-10T03:00:00.000Z",
          announcedAt: "2026-12-10T02:00:05.000Z",
          resolvedAt: null,
          status: "active",
        },
      ],
      theme: "cards",
      mode: "dark",
    });
    expect(props).toMatchObject({
      slug: "acme",
      theme: "cards",
      mode: "dark",
      accentColor: "#123456",
      backgroundColor: null,
      preview: true,
      feedUrl: "/acme/feed.xml",
      atomUrl: "/acme/atom.xml",
      badgeUrl: "/acme/badge.svg",
    });
    expect(props.upcomingMaintenance).toHaveLength(1);
    expect(props.maintenanceNotices).toHaveLength(1);
  });

  it("hides upcoming maintenance when the toggle is off and defaults slug", () => {
    const props = buildPreviewThemeProps({
      name: "",
      slug: "",
      logoUrl: null,
      accentColor: "",
      backgroundColor: "",
      announcement: "",
      showUpcomingMaintenance: false,
      upcomingMaintenance: [
        {
          windowId: "w1",
          name: "Maint",
          startsAt: "2026-12-10T02:00:00.000Z",
          endsAt: "2026-12-10T03:00:00.000Z",
          recurrence: "none",
        },
      ],
      monitors: [],
      groups: [],
      incidents: fallbackPreviewIncidents(),
      theme: "classic",
      mode: "light",
    });
    expect(props.upcomingMaintenance).toEqual([]);
    expect(props.slug).toBe("your-page");
    expect(props.feedUrl).toBe("/your-page/feed.xml");
  });

  it("resolves preview mode from saved appearance", () => {
    expect(resolvePreviewMode("dark")).toBe("dark");
    expect(resolvePreviewMode("light")).toBe("light");
    expect(resolvePreviewMode("system", false)).toBe("light");
    expect(resolvePreviewMode("system", true)).toBe("dark");
    expect(resolvePreviewMode(undefined)).toBe("light");
  });
});

describe("designer ordering and save payloads", () => {
  it("moves items and builds the initial shared order", () => {
    expect(moveTo(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveTo(["a", "b"], "missing", "a")).toEqual(["a", "b"]);

    const order = buildInitialOrder(
      ["m1", "m2", "m3"],
      { m1: "g1", m2: null, m3: "g1" },
      [{ id: "g1", name: "Core" }],
      {
        ...publicPage,
        monitors: [
          { ...publicPage.monitors[0]!, id: "m1", position: 2 },
          { ...publicPage.monitors[0]!, id: "m2", position: 0 },
          { ...publicPage.monitors[0]!, id: "m3", position: 3 },
        ],
        groups: [{ id: "g1", name: "Core", monitorIds: ["m1", "m3"], position: 1 }],
      },
    );
    expect(order).toEqual(["m2", "g1"]);
  });

  it("falls back to groups-first when public positions collide", () => {
    const order = buildInitialOrder(
      ["m1"],
      {},
      [{ id: "g1", name: "Core" }],
      {
        ...publicPage,
        monitors: [{ ...publicPage.monitors[0]!, id: "m1", position: 0 }],
        groups: [{ id: "g1", name: "Core", monitorIds: [], position: 0 }],
      },
    );
    expect(order).toEqual(["g1", "m1"]);
  });

  it("flattens order with groups followed by members and safety net", () => {
    expect(
      flattenedOrder(
        ["g1", "m3"],
        ["m1", "m2", "m3"],
        [{ id: "g1", name: "Core" }],
        { m1: "g1", m2: "g1", m3: null },
      ),
    ).toEqual(["g1", "m1", "m2", "m3"]);

    expect(
      flattenedOrder([], ["m1"], [{ id: "g1", name: "Core" }], { m1: null }),
    ).toEqual(["m1", "g1"]);
  });

  it("includes theme + mode in create and update payloads", () => {
    const state = {
      name: "Acme Status",
      slug: " acme ",
      monitorIds: ["m1", "m2"],
      accentColor: "#123456",
      backgroundColor: "",
      announcement: "  Hello  ",
      showUpcomingMaintenance: true,
      theme: "terminal" as const,
      themeMode: "dark" as const,
      groups: [{ id: "g1", name: "Core" }],
      assignments: { m1: "g1", m2: null },
      order: ["g1", "m2"],
    };
    expect(buildCreatePayload(state)).toEqual({
      name: "Acme Status",
      slug: "acme",
      monitorIds: ["m1", "m2"],
      theme: "terminal",
      themeMode: "dark",
    });
    expect(buildCreatePayload({ ...state, slug: "  " })).not.toHaveProperty("slug");
    expect(buildCreateBrandingPatch(state)).toEqual({
      accentColor: "#123456",
      backgroundColor: null,
      announcement: "Hello",
      showUpcomingMaintenance: true,
    });
    expect(buildUpdatePayload(state)).toEqual({
      name: "Acme Status",
      monitorIds: ["m1", "m2"],
      assignments: [
        { monitorId: "m1", groupId: "g1" },
        { monitorId: "m2", groupId: null },
      ],
      order: ["g1", "m1", "m2"],
      accentColor: "#123456",
      backgroundColor: null,
      announcement: "Hello",
      showUpcomingMaintenance: true,
      theme: "terminal",
      themeMode: "dark",
    });
  });

  it("includes auto-maintenance and monitor overrides when provided", () => {
    const state = {
      name: "Acme Status",
      slug: "acme",
      monitorIds: ["m1"],
      accentColor: "",
      backgroundColor: "",
      announcement: "",
      showUpcomingMaintenance: false,
      autoAnnounceMaintenance: false,
      theme: "classic" as const,
      themeMode: "system" as const,
      monitorOverrides: [{ monitorId: "m1", displayName: "Public API", description: null }],
      groups: [],
      assignments: { m1: null },
      order: ["m1"],
    };
    expect(buildCreatePayload(state)).toMatchObject({ autoAnnounceMaintenance: false });
    expect(buildCreateBrandingPatch(state)).toMatchObject({
      autoAnnounceMaintenance: false,
      monitorOverrides: [{ monitorId: "m1", displayName: "Public API", description: null }],
    });
    expect(buildUpdatePayload(state)).toMatchObject({
      autoAnnounceMaintenance: false,
      monitorOverrides: [{ monitorId: "m1", displayName: "Public API", description: null }],
    });
  });
});
