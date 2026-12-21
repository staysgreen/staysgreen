import { describe, expect, it } from "vitest";

import {
  aggregateBadgeStatus,
  averageUptime,
  badgeUptimePercent,
  buildStatusBadgeSvg,
  formatUptimePercent,
  normalizeAccentColor,
  parseBadgeStyle,
  parseBadgeUptime,
  statusColor,
  type BadgeUptimeSource,
} from "./badge";

const monitor = (status: string, isInMaintenance = false) => ({ status, isInMaintenance });

describe("parseBadgeStyle", () => {
  it("accepts the three supported styles", () => {
    expect(parseBadgeStyle("flat")).toBe("flat");
    expect(parseBadgeStyle("flat-square")).toBe("flat-square");
    expect(parseBadgeStyle("plastic")).toBe("plastic");
  });

  it("falls back to flat for missing or unknown values", () => {
    expect(parseBadgeStyle(undefined)).toBe("flat");
    expect(parseBadgeStyle(null)).toBe("flat");
    expect(parseBadgeStyle("")).toBe("flat");
    expect(parseBadgeStyle("glossy")).toBe("flat");
    expect(parseBadgeStyle("FLAT")).toBe("flat");
  });
});

describe("parseBadgeUptime", () => {
  it("accepts the supported windows", () => {
    expect(parseBadgeUptime("24h")).toBe("24h");
    expect(parseBadgeUptime("7d")).toBe("7d");
    expect(parseBadgeUptime("90d")).toBe("90d");
  });

  it("yields null for missing or unknown values", () => {
    expect(parseBadgeUptime(undefined)).toBeNull();
    expect(parseBadgeUptime(null)).toBeNull();
    expect(parseBadgeUptime("")).toBeNull();
    expect(parseBadgeUptime("30d")).toBeNull();
    expect(parseBadgeUptime("90 days")).toBeNull();
  });
});

describe("aggregateBadgeStatus", () => {
  it("is operational for an empty or all-healthy page", () => {
    expect(aggregateBadgeStatus([])).toBe("operational");
    expect(aggregateBadgeStatus([monitor("up"), monitor("up")])).toBe("operational");
    // paused/pending count as operational (banner logic)
    expect(aggregateBadgeStatus([monitor("up"), monitor("paused"), monitor("pending")])).toBe(
      "operational",
    );
  });

  it("reports degraded on partial outages", () => {
    expect(aggregateBadgeStatus([monitor("up"), monitor("down")])).toBe("degraded");
  });

  it("reports degraded when a monitor status is degraded", () => {
    expect(aggregateBadgeStatus([monitor("up"), monitor("degraded")])).toBe("degraded");
    expect(aggregateBadgeStatus([monitor("degraded"), monitor("down")])).toBe("degraded");
    expect(aggregateBadgeStatus([monitor("degraded"), monitor("paused")])).toBe("degraded");
  });

  it("ignores degraded monitors inside a maintenance window (silenced)", () => {
    expect(aggregateBadgeStatus([monitor("up"), monitor("degraded", true)])).toBe("maintenance");
    expect(aggregateBadgeStatus([monitor("degraded", true), monitor("down", false)])).toBe("degraded");
  });

  it("reports down only when every monitor is down", () => {
    expect(aggregateBadgeStatus([monitor("down"), monitor("down")])).toBe("down");
  });

  it("reports maintenance when any monitor is in a maintenance window", () => {
    expect(aggregateBadgeStatus([monitor("up"), monitor("up", true)])).toBe("maintenance");
  });

  it("keeps banner precedence (maintenance beats a down monitor inside a maintenance window)", () => {
    expect(aggregateBadgeStatus([monitor("down", true), monitor("up", true)])).toBe("maintenance");
  });
});

describe("normalizeAccentColor", () => {
  it("accepts hex colors", () => {
    expect(normalizeAccentColor("#4c1")).toBe("#4c1");
    expect(normalizeAccentColor("#a855f7")).toBe("#a855f7");
    expect(normalizeAccentColor(" #00FF00 ")).toBe("#00FF00");
  });

  it("rejects non-hex values", () => {
    expect(normalizeAccentColor(null)).toBeNull();
    expect(normalizeAccentColor("")).toBeNull();
    expect(normalizeAccentColor("red")).toBeNull();
    expect(normalizeAccentColor("#12345")).toBeNull();
    expect(normalizeAccentColor('"><script>')).toBeNull();
  });
});

describe("statusColor", () => {
  it("uses per-status defaults", () => {
    expect(statusColor("operational", null)).toBe("#4c1");
    expect(statusColor("degraded", null)).toBe("#dfb317");
    expect(statusColor("down", null)).toBe("#e05d44");
    expect(statusColor("maintenance", null)).toBe("#007ec6");
  });

  it("lets accentColor tint only the operational state", () => {
    expect(statusColor("operational", "#a855f7")).toBe("#a855f7");
    expect(statusColor("degraded", "#a855f7")).toBe("#dfb317");
    expect(statusColor("down", "#a855f7")).toBe("#e05d44");
    expect(statusColor("maintenance", "#a855f7")).toBe("#007ec6");
  });

  it("ignores invalid accents", () => {
    expect(statusColor("operational", "purple")).toBe("#4c1");
  });
});

describe("formatUptimePercent", () => {
  it("rounds to 2 decimals and trims trailing zeros", () => {
    expect(formatUptimePercent(99.976)).toBe("99.98%");
    expect(formatUptimePercent(100)).toBe("100%");
    expect(formatUptimePercent(96.3)).toBe("96.3%");
    expect(formatUptimePercent(99.9)).toBe("99.9%");
  });
});

describe("averageUptime", () => {
  it("averages only the monitors with data", () => {
    expect(averageUptime([100, 98, null])).toBe(99);
    expect(averageUptime([99.995, 100])).toBe(100);
  });

  it("yields null when nothing has data", () => {
    expect(averageUptime([])).toBeNull();
    expect(averageUptime([null, undefined])).toBeNull();
  });
});

describe("badgeUptimePercent", () => {
  const source: BadgeUptimeSource = {
    getMonitorUptimeWindows: async (id) => ({ h24: 100, d7: id === "a" ? 99.5 : 98.5, d30: 99 }),
    getMonitorDailyUptime: async () => ({
      name: "site",
      daily: [
        { date: "2026-12-01", total: 900, ok: 899 },
        { date: "2026-12-02", total: 0, ok: 0 },
      ],
    }),
  };

  it("averages 7d windows across monitors", async () => {
    await expect(badgeUptimePercent(source, ["a", "b"], "7d")).resolves.toBe(99);
  });

  it("aggregates 90d daily totals (days without checks ignored)", async () => {
    await expect(badgeUptimePercent(source, ["a"], "90d")).resolves.toBe(99.9);
  });

  it("yields null when 90d has no data", async () => {
    const empty: BadgeUptimeSource = {
      getMonitorUptimeWindows: async () => ({ h24: null, d7: null, d30: null }),
      getMonitorDailyUptime: async () => ({ name: "site", daily: [] }),
    };
    await expect(badgeUptimePercent(empty, ["a"], "90d")).resolves.toBeNull();
    await expect(badgeUptimePercent(empty, ["a"], "7d")).resolves.toBeNull();
  });
});

describe("buildStatusBadgeSvg", () => {
  const input = {
    style: "flat" as const,
    pageName: "Status",
    accentColor: null,
    status: "operational" as const,
  };

  it("renders a standalone svg document", () => {
    const svg = buildStatusBadgeSvg(input);
    expect(svg.startsWith("<svg xmlns")).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(svg).toContain('height="20"');
  });

  it("shows status and uptime suffix in the value section", () => {
    const plain = buildStatusBadgeSvg(input);
    expect(plain).toContain(">operational<");
    expect(plain).not.toContain("% (");

    const withUptime = buildStatusBadgeSvg({
      ...input,
      uptime: { window: "90d", percent: 99.975 },
    });
    expect(withUptime).toContain(">operational 99.98% (90d)<");
  });

  it("falls back to the default label for blank page names", () => {
    expect(buildStatusBadgeSvg({ ...input, pageName: "  " })).toContain(">status</text>");
  });

  it("escapes XML entities in labels", () => {
    const svg = buildStatusBadgeSvg({
      ...input,
      pageName: `Acme & Co <prod> "v2" 'x'`,
    });
    expect(svg).toContain("Acme &amp; Co &lt;prod&gt; &quot;v2&quot; &apos;x&apos;");
    expect(svg).not.toContain("Acme & Co <prod>");
  });

  it("uses the accent color while operational", () => {
    const svg = buildStatusBadgeSvg({ ...input, accentColor: "#a855f7" });
    expect(svg).toContain('fill="#a855f7"');
  });

  it("applies the three styles", () => {
    const flat = buildStatusBadgeSvg(input);
    expect(flat).toContain('rx="3"');
    expect(flat).toMatch(/linearGradient id="b-/);
    expect(flat).toMatch(/<rect width="\d+" height="20" fill="url\(#b-/);

    const square = buildStatusBadgeSvg({ ...input, style: "flat-square" });
    expect(square).toContain('rx="0"');
    expect(square).not.toContain("linearGradient");

    const plastic = buildStatusBadgeSvg({ ...input, style: "plastic" });
    expect(plastic).toContain('rx="3"');
    expect(plastic).toContain('stop-opacity=".35"');
  });

  it("gives long names proportionally wider badges", () => {
    const short = buildStatusBadgeSvg(input);
    const long = buildStatusBadgeSvg({
      ...input,
      pageName: "Acme Cloud Production Platform Services",
    });
    const widthOf = (svg: string) => /width="(\d+)" height="20"/.exec(svg)?.[1];
    expect(Number(widthOf(long)!)).toBeGreaterThan(Number(widthOf(short)!));
  });

  it("derives unique gradient ids for different content", () => {
    const a = buildStatusBadgeSvg(input);
    const b = buildStatusBadgeSvg({ ...input, status: "down" });
    const idOf = (svg: string) => /linearGradient id="(b-[^"]+)"/.exec(svg)?.[1];
    expect(idOf(a)).not.toBe(idOf(b));
  });

  it("renders a degraded badge with the amber semantic fill", () => {
    const svg = buildStatusBadgeSvg({ ...input, status: "degraded", accentColor: "#a855f7" });
    expect(svg).toContain(">degraded<");
    expect(svg).toContain('fill="#dfb317"');
    expect(svg).not.toContain('fill="#a855f7"');
  });
});
