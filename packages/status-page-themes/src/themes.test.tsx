import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createSampleThemeProps } from "./fixtures";
import { STATUS_PAGE_THEMES, type StatusPageThemeId } from "./registry";
import { StatusPageTheme } from "./StatusPageTheme";
import type { ThemeEditor } from "./types";

const THEME_ROOT_CLASS: Record<StatusPageThemeId, string> = {
  classic: "spt-classic",
  minimal: "spt-minimal",
  terminal: "spt-terminal",
  cards: "spt-cards",
  warm: "spt-warm",
};

const THEME_ROW_CLASS: Record<StatusPageThemeId, string> = {
  classic: "spt-classic-row",
  minimal: "spt-minimal-monitor",
  terminal: "spt-terminal-row",
  cards: "spt-cards-card",
  warm: "spt-warm-monitor",
};

const THEME_STATUS_CLASS: Record<StatusPageThemeId, string> = {
  classic: "spt-badge--down",
  minimal: "spt-minimal-status--down",
  terminal: "spt-terminal-tag--down",
  cards: "spt-cards-status--down",
  warm: "spt-warm-status--down",
};

const THEME_DOWN_TEXT: Record<StatusPageThemeId, string> = {
  classic: ">down<",
  minimal: "Down",
  terminal: "[DOWN]",
  cards: "Down",
  warm: "Down",
};

const THEME_MAINT_TEXT: Record<StatusPageThemeId, string> = {
  classic: ">maintenance<",
  minimal: "Maintenance",
  terminal: "[MAINT]",
  cards: "Maintenance",
  warm: "Maintenance",
};

describe("StatusPageTheme", () => {
  for (const theme of STATUS_PAGE_THEMES) {
    for (const mode of ["light", "dark"] as const) {
      it(`renders ${theme.id} in ${mode} mode with all sections and statuses`, () => {
        const html = renderToStaticMarkup(
          <StatusPageTheme
            {...createSampleThemeProps({ theme: theme.id, mode })}
          />,
        );

        // root/theme markers + distinct markup per theme
        expect(html).toContain(`data-spt-theme="${theme.id}"`);
        expect(html).toContain(`data-spt-mode="${mode}"`);
        expect(html).toContain(`class="${THEME_ROOT_CLASS[theme.id]}"`);
        expect(html).toContain(THEME_ROW_CLASS[theme.id]);
        expect(html).toContain('data-spt-status="down"');
        expect(html).toContain('data-spt-status="maintenance"');
        expect(html).toContain('data-spt-status="paused"');
        expect(html).toContain('data-spt-status="pending"');

        // page identity + announcement
        expect(html).toContain("Acme Cloud Status");
        expect(html).toContain("Scheduled database upgrades this weekend");

        // overall status (down wins) + groups + monitors
        expect(html).toContain("Some systems are experiencing issues");
        expect(html).toContain("Core Platform");
        expect(html).toContain("Data &amp; Storage");
        expect(html).toContain("API Gateway");
        expect(html).toContain("Payments API");
        expect(html).toContain("Database Cluster");
        expect(html).toContain("Background Jobs");
        expect(html).toContain("Documentation Site");
        expect(html).toContain(THEME_STATUS_CLASS[theme.id]);
        expect(html).toContain(THEME_DOWN_TEXT[theme.id]);
        expect(html).toContain(THEME_MAINT_TEXT[theme.id]);
        expect(html).toContain("99.98% uptime (24h)");
        expect(html).toContain("99.96% uptime (90 days)");
        expect(html).toContain("no data yet");
        expect(html).toContain("Public API edge and request routing");
        expect(html).toContain("Card authorizations and refunds");
        expect(html).toContain("spt-bar--degraded");

        // maintenance, incidents + timeline updates, subscribe, footer links
        expect(html).toContain("Weekly database maintenance");
        expect(html).toContain("2026-12-27 02:00 → 03:00 UTC");
        expect(html).toContain("weekly");
        expect(html).toContain("Incident &amp; maintenance history");
        expect(html).toContain("Scheduled maintenance");
        expect(html).toContain("completed");
        expect(html).toContain("Elevated error rates on card authorizations");
        expect(html).toContain("investigating");
        expect(html).toContain("Rolled back the deploy");
        expect(html).toContain("performance");
        expect(html).toContain("Response time 1200 ms exceeded the 500 ms threshold");
        expect(html).toContain("Root cause");
        expect(html).toContain("A bad deploy configuration caused upstream timeouts.");
        expect(html).toContain("Read the postmortem");
        expect(html).toContain('href="/acme-status/postmortems/inc-api"');
        expect(html).toContain("Subscribe to updates");
        expect(html).toContain("you@example.com");
        expect(html).toContain("/acme-status/feed.xml");
        expect(html).toContain("/acme-status/atom.xml");
        expect(html).toContain("/acme-status/badge.svg");
      });
    }

    it(`renders all-up, maintenance and empty states for ${theme.id}`, () => {
      const base = createSampleThemeProps({ theme: theme.id, mode: "light" });

      const allUp = renderToStaticMarkup(
        <StatusPageTheme
          {...base}
          monitors={base.monitors.map((m) => ({
            ...m,
            status: "up",
            isInMaintenance: false,
            uptime24h: 100,
            history: { uptime90d: 100, daily: [{ date: "2026-12-21T00:00:00.000Z", uptime: 100 }] },
          }))}
        />,
      );
      expect(allUp).toContain("All systems operational");
      if (theme.id === "terminal") {
        expect(allUp).toContain("UPTIME_90D 100%");
      } else if (theme.id === "cards" || theme.id === "warm") {
        expect(allUp).toContain("90-day uptime");
        expect(allUp).toContain("100%");
      } else {
        expect(allUp).toContain("90-day uptime 100%");
      }

      const maintenance = renderToStaticMarkup(
        <StatusPageTheme
          {...base}
          monitors={base.monitors.map((m) => ({ ...m, status: "up", isInMaintenance: m.id === "database" }))}
        />,
      );
      expect(maintenance).toContain("Maintenance in progress");
      expect(maintenance).toContain("Database Cluster");

      const empty = renderToStaticMarkup(
        <StatusPageTheme
          {...base}
          monitors={[]}
          groups={[]}
          announcement={null}
          showUpcomingMaintenance={false}
          upcomingMaintenance={[]}
          maintenanceNotices={[]}
          incidents={{ items: [], page: 1, pageSize: 10, hasMore: false }}
        />,
      );
      expect(empty).toContain("No monitors published on this page yet.");
      expect(empty).toContain("No incidents or maintenance recorded.");
      expect(empty).not.toContain("Scheduled maintenance");
      expect(empty).toContain("Subscribe to updates");
    });
  }

  it("renders the degraded performance state across themes", () => {
    for (const theme of STATUS_PAGE_THEMES) {
      const base = createSampleThemeProps({ theme: theme.id });
      const html = renderToStaticMarkup(
        <StatusPageTheme
          {...base}
          monitors={base.monitors.map((m) => ({
            ...m,
            status: m.id === "payments" ? "degraded" : "up",
            isInMaintenance: false,
          }))}
          maintenanceNotices={[]}
        />,
      );
      expect(html).toContain("Some systems are experiencing degraded performance");
      expect(html).toContain("degraded");
      expect(html).toContain("spt-bar--degraded");
    }
  });

  it("renders no-history empty state copy", () => {
    for (const theme of STATUS_PAGE_THEMES) {
      const base = createSampleThemeProps({ theme: theme.id });
      const html = renderToStaticMarkup(
        <StatusPageTheme
          {...base}
          monitors={[
            {
              ...base.monitors[0]!,
              history: { uptime90d: null, daily: [] },
              recentChecks: [],
              uptime24h: null,
              lastCheckedAt: null,
            },
          ]}
          groups={[]}
        />,
      );
      expect(html).toContain("no 90-day data yet");
      expect(html).toContain("no data yet");
    }
  });

  it("applies accent/background overrides and logo", () => {
    const html = renderToStaticMarkup(
      <StatusPageTheme
        {...createSampleThemeProps({
          theme: "classic",
          mode: "light",
          logoUrl: "https://cdn.example.com/logo.png",
          accentColor: "#123456",
          backgroundColor: "#0b0f19",
        })}
      />,
    );
    expect(html).toContain("--spt-accent:#123456");
    expect(html).toContain("--spt-bg:#0b0f19");
    expect(html).toContain('src="https://cdn.example.com/logo.png"');
    expect(html).toContain('alt="Acme Cloud Status"');
  });

  it("falls back to classic for unknown theme ids and shows editor hooks in every theme", () => {
    const editor: ThemeEditor = {
      renderLogo: (className) => <span data-editor-logo={className}>logo slot</span>,
      renderTitle: (className) => <input data-editor-title={className} aria-label="Page name" />,
      monitorProps: () => ({ "data-editor-row": "true" }),
      renderMonitorBefore: () => <span data-editor-grip="true" />,
      renderMonitorTools: () => <button data-editor-remove="true">x</button>,
      groupProps: () => ({ "data-editor-group": "true" }),
      groupHeaderProps: () => ({ "data-editor-group-head": "true" }),
      renderGroupTitle: (group, className) => <span data-editor-group-title={className}>{group.name}</span>,
      renderGroupTools: () => <button data-editor-group-del="true">del</button>,
      renderGroupEmpty: () => <p data-editor-group-empty="true">empty</p>,
      renderBeforeList: () => <button data-editor-add="true">Add monitors</button>,
      renderAfterList: () => <button data-editor-add-group="true">Add group</button>,
    };
    for (const theme of STATUS_PAGE_THEMES) {
      const html = renderToStaticMarkup(
        <StatusPageTheme
          {...createSampleThemeProps({
            theme: theme.id,
            mode: "light",
            editor,
          })}
        />,
      );
      expect(html).toContain("spt-editable");
      expect(html).toContain("data-editor-title");
      expect(html).toContain("data-editor-row");
      expect(html).toContain("data-editor-grip");
      expect(html).toContain("data-editor-remove");
      expect(html).toContain("data-editor-group");
      expect(html).toContain("data-editor-group-head");
      expect(html).toContain("data-editor-group-title");
      expect(html).toContain("data-editor-group-del");
      expect(html).toContain("data-editor-add");
      expect(html).toContain("data-editor-add-group");
    }

    const fallback = renderToStaticMarkup(
      <StatusPageTheme {...createSampleThemeProps({ theme: "does-not-exist" })} />,
    );
    expect(fallback).toContain('data-spt-theme="classic"');
  });

  it("renders empty-group guidance when a group has no members", () => {
    for (const theme of STATUS_PAGE_THEMES) {
      const html = renderToStaticMarkup(
        <StatusPageTheme
          {...createSampleThemeProps({
            theme: theme.id,
            groups: [{ id: "empty", name: "Empty Group", monitorIds: [], position: 0 }],
          })}
        />,
      );
      expect(html).toContain("Empty Group");
      expect(html).toContain("No monitors in this group yet.");
    }
  });

  it("renders preview mode with inert footer links", () => {
    const html = renderToStaticMarkup(
      <StatusPageTheme {...createSampleThemeProps({ theme: "minimal", preview: true })} />,
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('href="#"');
  });

  it("can hide subscribe/footer for compact theme thumbnails", () => {
    for (const theme of STATUS_PAGE_THEMES) {
      const html = renderToStaticMarkup(
        <StatusPageTheme
          {...createSampleThemeProps({ theme: theme.id })}
          showSubscribe={false}
          showFooter={false}
        />,
      );
      expect(html).not.toContain("spt-subscribe");
      expect(html).not.toContain("spt-footer");
    }
  });
});
