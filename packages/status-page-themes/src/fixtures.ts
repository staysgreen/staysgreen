import type {
  StatusPageThemeProps,
  ThemeCheck,
  ThemeDailyPoint,
  ThemeIncident,
  ThemeMaintenanceNotice,
  ThemeMonitor,
} from "./types";

/** Deterministic UTC day string N days before the fixed fixture date. */
function fixtureDay(offset: number): string {
  const base = Date.UTC(2026, 11, 21);
  const d = new Date(base - offset * 86_400_000);
  return `${d.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

function dailyHistory(
  pattern: (index: number) => number | null,
  days = 90,
): ThemeDailyPoint[] {
  const out: ThemeDailyPoint[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const index = days - 1 - i;
    out.push({ date: fixtureDay(i), uptime: pattern(index) });
  }
  return out;
}

function healthyDaily(): ThemeDailyPoint[] {
  return dailyHistory((i) => {
    if (i === 14) return 99.2;
    if (i === 43) return 97.8;
    if (i === 71) return null;
    return 100;
  });
}

function shakyDaily(): ThemeDailyPoint[] {
  return dailyHistory((i) => {
    if (i === 0) return 0;
    if (i >= 86) return 94.4;
    if (i === 30) return 99.1;
    if (i === 61) return null;
    return 100;
  });
}

function checksPattern(failAtEnd = 0, slowAt: number | null = null): ThemeCheck[] {
  const out: ThemeCheck[] = [];
  const base = Date.UTC(2026, 11, 21, 12, 0, 0);
  for (let i = 0; i < 30; i += 1) {
    const ok = failAtEnd > 0 ? i < 30 - failAtEnd : i !== 19;
    out.push({
      ok,
      ...(slowAt === i ? { slow: true } : {}),
      checkedAt: new Date(base - (29 - i) * 60_000).toISOString(),
    });
  }
  return out;
}

const SAMPLE_INCIDENTS: ThemeIncident[] = [
  {
    id: "inc-payments",
    monitorId: "payments",
    monitorName: "Payments API",
    message: "Elevated error rates on card authorizations",
    startedAt: "2026-12-21T09:42:00.000Z",
    resolvedAt: null,
    updates: [
      {
        status: "investigating",
        message: "We are investigating elevated error rates on the payments API.",
        createdAt: "2026-12-21T09:45:00.000Z",
        authorName: "On-call engineer",
      },
      {
        status: "identified",
        message: "A database connection pool exhaustion is causing timeouts.",
        createdAt: "2026-12-21T10:02:00.000Z",
        authorName: "On-call engineer",
      },
    ],
  },
  {
    id: "inc-api",
    monitorId: "api-gateway",
    monitorName: "API Gateway",
    message: "Brief 5xx spike after a routine deploy",
    startedAt: "2026-12-14T16:20:00.000Z",
    resolvedAt: "2026-12-14T16:44:00.000Z",
    rootCause: "A bad deploy configuration caused upstream timeouts.",
    postmortemPublishedAt: "2026-12-15T09:00:00.000Z",
    updates: [
      {
        status: "investigating",
        message: "We are looking into a spike in 5xx responses.",
        createdAt: "2026-12-14T16:24:00.000Z",
        authorName: "Platform team",
      },
      {
        status: "resolved",
        message: "Rolled back the deploy; error rates are back to normal.",
        createdAt: "2026-12-14T16:44:00.000Z",
        authorName: null,
      },
    ],
  },
  {
    id: "inc-performance",
    monitorId: "api-gateway",
    monitorName: "API Gateway",
    kind: "performance",
    message: "Response time 1200 ms exceeded the 500 ms threshold",
    startedAt: "2026-12-18T11:10:00.000Z",
    resolvedAt: "2026-12-18T11:45:00.000Z",
    updates: [
      {
        status: "investigating",
        message: "Investigating elevated API response times.",
        createdAt: "2026-12-18T11:14:00.000Z",
        authorName: "Platform team",
      },
    ],
  },
];

export function createSampleThemeProps(
  overrides: Partial<StatusPageThemeProps> = {},
): StatusPageThemeProps {
  const monitors: ThemeMonitor[] = [
    {
      id: "api-gateway",
      name: "API Gateway",
      description: "Public API edge and request routing",
      status: "up",
      groupId: "core",
      position: 0,
      isInMaintenance: false,
      uptime24h: 99.98,
      lastCheckedAt: "2026-12-21T12:00:00.000Z",
      recentChecks: checksPattern(0, 5),
      history: { uptime90d: 99.96, daily: healthyDaily() },
    },
    {
      id: "payments",
      name: "Payments API",
      description: "Card authorizations and refunds",
      status: "down",
      groupId: "core",
      position: 1,
      isInMaintenance: false,
      uptime24h: 97.2,
      lastCheckedAt: "2026-12-21T12:00:00.000Z",
      recentChecks: checksPattern(4),
      history: { uptime90d: 98.7, daily: shakyDaily() },
    },
    {
      id: "database",
      name: "Database Cluster",
      status: "up",
      groupId: "data",
      position: 2,
      isInMaintenance: true,
      uptime24h: 100,
      lastCheckedAt: "2026-12-21T11:59:00.000Z",
      recentChecks: checksPattern(),
      history: { uptime90d: 99.99, daily: healthyDaily() },
    },
    {
      id: "jobs",
      name: "Background Jobs",
      status: "paused",
      groupId: "data",
      position: 3,
      isInMaintenance: false,
      uptime24h: null,
      lastCheckedAt: null,
      recentChecks: [],
      history: null,
    },
    {
      id: "docs",
      name: "Documentation Site",
      status: "pending",
      groupId: null,
      position: 4,
      isInMaintenance: false,
      uptime24h: null,
      lastCheckedAt: null,
      recentChecks: [],
      history: null,
    },
  ];

  return {
    slug: "acme-status",
    name: "Acme Cloud Status",
    logoUrl: null,
    accentColor: null,
    backgroundColor: null,
    announcement: "Scheduled database upgrades this weekend — see maintenance below.",
    theme: "classic",
    mode: "light",
    monitors,
    groups: [
      { id: "core", name: "Core Platform", monitorIds: ["api-gateway", "payments"], position: 0 },
      { id: "data", name: "Data & Storage", monitorIds: ["database", "jobs"], position: 1 },
    ],
    showUpcomingMaintenance: true,
    upcomingMaintenance: [
      {
        windowId: "maint-weekly",
        name: "Weekly database maintenance",
        startsAt: "2026-12-27T02:00:00.000Z",
        endsAt: "2026-12-27T03:00:00.000Z",
        recurrence: "weekly",
      },
      {
        windowId: "maint-network",
        name: "Cloud provider network upgrade",
        startsAt: "2026-12-29T22:00:00.000Z",
        endsAt: "2026-12-30T00:00:00.000Z",
        recurrence: "none",
      },
    ],
    incidents: {
      items: SAMPLE_INCIDENTS,
      page: 1,
      pageSize: 10,
      hasMore: false,
    },
    maintenanceNotices: createSampleMaintenanceNotices(),
    feedUrl: "/acme-status/feed.xml",
    badgeUrl: "/acme-status/badge.svg",
    ...overrides,
  };
}

/** Compact healthy fixture used by the dashboard's theme picker thumbnails. */
export function createThemeThumbnailProps(
  overrides: Partial<StatusPageThemeProps> = {},
): StatusPageThemeProps {
  const base = createSampleThemeProps();
  const healthy: ThemeMonitor[] = [
    {
      ...base.monitors[0]!,
      status: "up",
      isInMaintenance: false,
      recentChecks: checksPattern(),
      history: { uptime90d: 99.98, daily: healthyDaily() },
    },
    {
      ...base.monitors[2]!,
      id: "cdn",
      name: "CDN & Edge",
      status: "up",
      isInMaintenance: false,
      uptime24h: 99.99,
      recentChecks: checksPattern(),
      history: { uptime90d: 100, daily: healthyDaily() },
    },
  ];
  return {
    ...base,
    name: "Acme Status",
    announcement: null,
    monitors: healthy,
    groups: [{ id: "core", name: "Core Platform", monitorIds: ["api-gateway", "cdn"], position: 0 }],
    upcomingMaintenance: [],
    maintenanceNotices: [],
    incidents: { items: [], page: 1, pageSize: 10, hasMore: false },
    ...overrides,
  };
}

/** Sample published maintenance notices for history timeline tests/previews. */
export function createSampleMaintenanceNotices(): ThemeMaintenanceNotice[] {
  return [
    {
      id: "notice-db",
      windowId: "maint-weekly",
      name: "Weekly database maintenance",
      startsAt: "2026-12-20T02:00:00.000Z",
      endsAt: "2026-12-20T03:00:00.000Z",
      announcedAt: "2026-12-20T02:00:05.000Z",
      resolvedAt: "2026-12-20T03:00:06.000Z",
      status: "completed",
    },
    {
      id: "notice-network",
      windowId: "maint-network",
      name: "Cloud provider network upgrade",
      startsAt: "2026-12-21T08:00:00.000Z",
      endsAt: "2026-12-21T10:00:00.000Z",
      announcedAt: "2026-12-21T08:00:04.000Z",
      resolvedAt: null,
      status: "active",
    },
  ];
}
