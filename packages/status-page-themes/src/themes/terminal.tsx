import {
  buildThemeTimeline,
  checkTitle,
  checkTone,
  dayBarTitle,
  dayBucketTone,
  effectiveMonitorDescription,
  effectiveMonitorName,
  effectiveMonitorStatus,
  formatDuration,
  formatUtcDateTime,
  formatUtcWindow,
  groupStatusLabel,
  incidentDuration,
  incidentUpdateTone,
  lastCheckedText,
  layoutGroups,
  maintenanceNoticeCompleted,
  statusCode,
  summarizeStatusPage,
  uptime24hText,
  uptime90dText,
} from "../data";
import { ThemeFooter } from "../shared/ThemeFooter";
import { ThemeSubscribeForm } from "../shared/SubscribeForm";
import type {
  StatusPageThemeProps,
  ThemeEditor,
  ThemeGroupLayout,
  ThemeIncident,
  ThemeMaintenanceNotice,
  ThemeMonitor,
} from "../types";

function TerminalMonitor({ monitor, editor }: { monitor: ThemeMonitor; editor?: ThemeEditor }) {
  const status = effectiveMonitorStatus(monitor);
  const checks = monitor.recentChecks;
  const okCount = checks.filter((c) => c.ok).length;
  const daily = monitor.history?.daily ?? [];
  const displayName = effectiveMonitorName(monitor);
  const description = effectiveMonitorDescription(monitor);
  return (
    <li
      {...editor?.monitorProps?.(monitor)}
      className="spt-terminal-row spt-monitor"
      data-spt-monitor={monitor.id}
      data-spt-status={status}
    >
      {editor?.renderMonitorBefore?.(monitor)}
      <div className="spt-terminal-row-main">
        <span className={`spt-terminal-tag spt-terminal-tag--${status}`}>
          [{statusCode(status)}]
        </span>
        <span className="spt-terminal-name">{displayName}</span>
        <span className="spt-terminal-uptime">{uptime24hText(monitor)}</span>
      </div>
      {description ? <p className="spt-terminal-desc">{description}</p> : null}
      <div className="spt-terminal-row-bars">
        <span className="spt-terminal-bars-label">checks</span>
        <div
          className="spt-terminal-bars"
          role="img"
          aria-label={
            checks.length === 0
              ? "No recent checks"
              : `Recent checks: ${okCount} of ${checks.length} successful`
          }
        >
          {checks.length === 0 ? (
            <span className="spt-terminal-bar spt-bar--none" aria-hidden="true" />
          ) : (
            checks.map((c, i) => (
              <span
                key={i}
                className={`spt-terminal-bar spt-bar--${checkTone(c)}`}
                title={checkTitle(c, c.checkedAt)}
                aria-hidden="true"
              />
            ))
          )}
        </div>
        {monitor.history ? (
          <>
            <span className="spt-terminal-bars-label">90d</span>
            <div
              className="spt-terminal-bars spt-terminal-bars--daily"
              role="img"
              aria-label={`90-day history: ${uptime90dText(monitor.history)}`}
            >
              {daily.length === 0 ? (
                <span className="spt-terminal-bar spt-bar--none" aria-hidden="true" />
              ) : (
                daily.map((d) => (
                  <span
                    key={d.date}
                    className={`spt-terminal-bar spt-bar--${dayBucketTone(d.uptime)}`}
                    title={dayBarTitle(d)}
                    aria-hidden="true"
                  />
                ))
              )}
            </div>
          </>
        ) : null}
      </div>
      <div className="spt-terminal-row-meta">
        {monitor.history ? <span>{uptime90dText(monitor.history)}</span> : null}
        {monitor.lastCheckedAt ? <span>{lastCheckedText(monitor.lastCheckedAt)}</span> : null}
      </div>
      {editor?.renderMonitorTools?.(monitor)}
    </li>
  );
}

function TerminalMaintenanceNotice({ notice }: { notice: ThemeMaintenanceNotice }) {
  const completed = maintenanceNoticeCompleted(notice);
  return (
    <li className="spt-terminal-incident spt-terminal-maint-notice">
      <div className="spt-terminal-incident-head">
        <span className={`spt-terminal-tag ${completed ? "spt-terminal-tag--up" : "spt-terminal-tag--maintenance"}`}>
          [{completed ? "completed" : "MAINT"}]
        </span>
        <span className="spt-terminal-incident-name">{notice.name}</span>
      </div>
      <p className="spt-terminal-incident-time">
        {formatUtcWindow(notice.startsAt, notice.endsAt)}
        {notice.resolvedAt
          ? ` · Completed ${formatUtcDateTime(notice.resolvedAt)}`
          : ` · Announced ${formatUtcDateTime(notice.announcedAt)}`}
      </p>
      <p className="spt-terminal-incident-msg">Scheduled maintenance</p>
    </li>
  );
}

function TerminalIncident({
  incident,
  linkBase,
  preview,
}: {
  incident: ThemeIncident;
  linkBase: string;
  preview?: boolean;
}) {
  const ongoing = !incident.resolvedAt;
  return (
    <li className="spt-terminal-incident">
      <div className="spt-terminal-incident-head">
        <span className={`spt-terminal-tag ${ongoing ? "spt-terminal-tag--down" : "spt-terminal-tag--up"}`}>
          [{ongoing ? "ONGOING" : "RESOLVED"}]
        </span>
        {incident.kind === "performance" ? (
          <span className="spt-terminal-tag spt-terminal-tag--degraded">[performance]</span>
        ) : null}
        <span className="spt-terminal-incident-name">{incident.monitorName}</span>
        <span className="spt-terminal-incident-duration">
          {formatDuration(incidentDuration(incident))}
        </span>
      </div>
      <p className="spt-terminal-incident-time">
        {formatUtcDateTime(incident.startedAt)} →{" "}
        {incident.resolvedAt ? formatUtcDateTime(incident.resolvedAt) : "ongoing"}
      </p>
      {incident.message ? <p className="spt-terminal-incident-msg">{incident.message}</p> : null}
      {incident.rootCause ? (
        <div className="spt-root-cause">
          <span className="spt-meta-label">Root cause</span>
          <p>{incident.rootCause}</p>
        </div>
      ) : null}
      {incident.updates.length > 0 ? (
        <ol className="spt-terminal-updates">
          {incident.updates.map((u, idx) => (
            <li key={idx} className={`spt-terminal-update spt-update--${incidentUpdateTone(u.status)}`}>
              <span className="spt-terminal-update-arrow" aria-hidden="true">
                └─
              </span>
              <span className="spt-terminal-update-status">[{u.status}]</span>
              <span className="spt-terminal-update-time">{formatUtcDateTime(u.createdAt)}</span>
              {u.authorName ? <span className="spt-terminal-update-author">{u.authorName}</span> : null}
              <p className="spt-terminal-update-msg">{u.message}</p>
            </li>
          ))}
        </ol>
      ) : null}
      {incident.postmortemPublishedAt ? (
        <div className="spt-postmortem-row">
          <a
            className="spt-terminal-postmortem-link spt-postmortem-link"
            href={preview ? "#" : `${linkBase}/postmortems/${encodeURIComponent(incident.id)}`}
          >
            Read the postmortem <span aria-hidden="true">→</span>
          </a>
          <span className="spt-muted">
            Published {formatUtcDateTime(incident.postmortemPublishedAt)}
          </span>
        </div>
      ) : null}
    </li>
  );
}

/** Terminal theme: monospace ops console with bracketed tags. */
export function TerminalTheme(props: StatusPageThemeProps) {
  const { slug, name, logoUrl, announcement, editor, preview } = props;
  // Previews render inside the dashboard (which already has a <main>), so
  // use a plain container there; the public page renders the real landmark.
  const Root = preview ? "div" : "main";
  const layout = layoutGroups({ monitors: props.monitors, groups: props.groups, order: props.order });
  const summary = summarizeStatusPage({ monitors: props.monitors, incidents: props.incidents });
  const incidents = props.incidents;
  const incidentItems = incidents?.items ?? [];
  const pageNumber = incidents?.page ?? 1;
  const timeline = buildThemeTimeline(incidents, props.maintenanceNotices, pageNumber);
  const linkBase = props.basePath ?? `/${encodeURIComponent(slug)}`;
  const feedUrl = props.feedUrl ?? `${linkBase}/feed.xml`;
  const atomUrl = props.atomUrl ?? `${linkBase}/atom.xml`;
  const badgeUrl = props.badgeUrl ?? `${linkBase}/badge.svg`;
  const statusTag =
    summary.tone === "down"
      ? "ISSUES"
      : summary.tone === "degraded"
        ? "DEGRADED"
        : summary.tone === "maintenance"
          ? "MAINT"
          : "OPERATIONAL";

  const logoNode = editor?.renderLogo ? (
    editor.renderLogo("spt-terminal-logo")
  ) : logoUrl ? (
    <img src={logoUrl} alt={name} className="spt-terminal-logo" />
  ) : null;
  const titleNode = editor?.renderTitle ? (
    editor.renderTitle("spt-terminal-title")
  ) : (
    <h1 className="spt-terminal-title">{name || "Untitled page"}</h1>
  );

  const renderGroup = (group: ThemeGroupLayout) => (
    <section
      key={group.id}
      {...editor?.groupProps?.(group)}
      className="spt-terminal-group spt-group-root"
      data-spt-group={group.id}
      aria-labelledby={`spt-terminal-group-${group.id}`}
    >
      <div className="spt-terminal-group-head" {...editor?.groupHeaderProps?.(group)}>
        <span className="spt-terminal-comment" aria-hidden="true">
          ##
        </span>
        {editor?.renderGroupTitle ? (
          editor.renderGroupTitle(group, "spt-terminal-group-name")
        ) : (
          <h2 id={`spt-terminal-group-${group.id}`} className="spt-terminal-group-name">
            {group.name}
          </h2>
        )}
        <span className={`spt-terminal-group-tag spt-terminal-group-tag--${group.status}`}>
          [{groupStatusLabel(group.status)}]
        </span>
        {editor?.renderGroupTools?.(group)}
      </div>
      <ul className="spt-terminal-list">
        {group.monitors.map((m) => (
          <TerminalMonitor key={m.id} monitor={m} editor={editor} />
        ))}
      </ul>
      {group.monitors.length === 0 ? (
        editor?.renderGroupEmpty ? (
          editor.renderGroupEmpty(group)
        ) : (
          <p className="spt-terminal-empty">No monitors in this group yet.</p>
        )
      ) : null}
    </section>
  );

  return (
    <Root
      {...(preview ? {} : { id: "main-content", tabIndex: -1 })}
      className="spt-terminal"
    >
      <div className="spt-terminal-frame">
        <div className="spt-terminal-chrome" aria-hidden="true">
          <span className="spt-terminal-dots">
            <span />
            <span />
            <span />
          </span>
          <span className="spt-terminal-chrome-title">status@{slug}</span>
          <span className="spt-terminal-chrome-meta">utf-8</span>
        </div>

        <header className="spt-terminal-header">
          <p className="spt-terminal-prompt">
            <span aria-hidden="true">$</span> status --page {slug}
          </p>
          <div className="spt-terminal-title-row">
            {logoNode}
            {titleNode}
          </div>
        </header>

        <section
          className={`spt-terminal-status spt-terminal-status--${summary.tone}`}
          aria-label="Overall status"
        >
          <span className="spt-terminal-key">STATUS</span>
          <span className="spt-terminal-status-tag">[{statusTag}]</span>
          <span className="spt-terminal-status-text" role="status">
            {summary.headline}
          </span>
          {summary.allOk && summary.overall90d !== null ? (
            <span className="spt-terminal-status-metric">UPTIME_90D {summary.overall90d}%</span>
          ) : null}
        </section>

        {announcement?.trim() ? (
          <div className="spt-terminal-note" role="note">
            <span className="spt-terminal-note-label">NOTE</span>
            <p>{announcement}</p>
          </div>
        ) : null}

        {editor?.renderBeforeList?.()}

        {props.monitors.length === 0 ? (
          <p className="spt-terminal-empty">
            {editor
              ? "No monitors published yet — add one above."
              : "No monitors published on this page yet."}
          </p>
        ) : (
          <div className="spt-terminal-sections">
            {layout.items.map((item) =>
              item.type === "group" ? (
                renderGroup(item.group)
              ) : (
                <ul key={item.monitor.id} className="spt-terminal-list spt-terminal-list--loose">
                  <TerminalMonitor monitor={item.monitor} editor={editor} />
                </ul>
              ),
            )}
          </div>
        )}

        {editor?.renderAfterList?.()}

        {props.showUpcomingMaintenance && (props.upcomingMaintenance?.length ?? 0) > 0 ? (
          <section className="spt-terminal-section" aria-labelledby="spt-terminal-maint-title">
            <h2 id="spt-terminal-maint-title" className="spt-terminal-section-title">
              <span className="spt-terminal-comment" aria-hidden="true">
                ##
              </span>{" "}
              scheduled_maintenance
            </h2>
            <ul className="spt-terminal-window-list">
              {props.upcomingMaintenance!.map((w) => (
                <li key={w.windowId} className="spt-terminal-window">
                  <div className="spt-terminal-window-head">
                    <span className="spt-terminal-window-name">{w.name}</span>
                    {w.recurrence === "weekly" ? (
                      <span className="spt-terminal-chip">[weekly]</span>
                    ) : null}
                  </div>
                  <span className="spt-terminal-window-time">
                    {formatUtcWindow(w.startsAt, w.endsAt)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="spt-terminal-section" aria-labelledby="spt-terminal-incidents-title">
          <h2 id="spt-terminal-incidents-title" className="spt-terminal-section-title">
            <span className="spt-terminal-comment" aria-hidden="true">
              ##
            </span>{" "}
            Incident &amp; maintenance history
          </h2>
          {timeline.length === 0 ? (
            <p className="spt-terminal-empty">No incidents or maintenance recorded.</p>
          ) : (
            <ol className="spt-terminal-incident-list">
              {timeline.map((entry) =>
                entry.kind === "maintenance" ? (
                  <TerminalMaintenanceNotice key={`notice-${entry.notice.id}`} notice={entry.notice} />
                ) : (
                  <TerminalIncident
                    key={entry.incident.id}
                    incident={entry.incident}
                    linkBase={linkBase}
                    preview={preview}
                  />
                ),
              )}
            </ol>
          )}
          {incidentItems.length > 0 && (pageNumber > 1 || incidents?.hasMore) ? (
            <div className="spt-terminal-pagination">
              {pageNumber > 1 ? (
                <a href={preview ? "#" : `?page=${pageNumber - 1}`}>[← newer]</a>
              ) : (
                <span />
              )}
              {incidents?.hasMore ? (
                <a href={preview ? "#" : `?page=${pageNumber + 1}`}>[older →]</a>
              ) : null}
            </div>
          ) : null}
        </section>

        {props.showSubscribe === false ? null : (
          <ThemeSubscribeForm slug={slug} preview={preview} />
        )}
        {props.showFooter === false ? null : (
          <ThemeFooter
            feedUrl={feedUrl}
            atomUrl={atomUrl}
            badgeUrl={badgeUrl}
            preview={preview}
          />
        )}
      </div>
    </Root>
  );
}
