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
  statusLabel,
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

function MinimalMonitor({ monitor, editor }: { monitor: ThemeMonitor; editor?: ThemeEditor }) {
  const status = effectiveMonitorStatus(monitor);
  const checks = monitor.recentChecks;
  const okCount = checks.filter((c) => c.ok).length;
  const daily = monitor.history?.daily ?? [];
  const displayName = effectiveMonitorName(monitor);
  const description = effectiveMonitorDescription(monitor);
  return (
    <li
      {...editor?.monitorProps?.(monitor)}
      className="spt-minimal-monitor spt-monitor"
      data-spt-monitor={monitor.id}
      data-spt-status={status}
    >
      {editor?.renderMonitorBefore?.(monitor)}
      <div className="spt-minimal-monitor-head">
        <div className="spt-minimal-monitor-title">
          <h3 className="spt-minimal-name">{displayName}</h3>
          <span className={`spt-minimal-status spt-minimal-status--${status}`}>
            <span className="spt-minimal-dot" aria-hidden="true" />
            {statusLabel(status)}
          </span>
        </div>
        <span className="spt-minimal-uptime">{uptime24hText(monitor)}</span>
      </div>
      {description ? <p className="spt-minimal-desc">{description}</p> : null}
      <div className="spt-minimal-strips">
        <div
          className="spt-minimal-strip spt-minimal-strip--recent"
          role="img"
          aria-label={
            checks.length === 0
              ? "No recent checks"
              : `Recent checks: ${okCount} of ${checks.length} successful`
          }
        >
          {checks.length === 0 ? (
            <span className="spt-minimal-bar spt-bar--none" aria-hidden="true" />
          ) : (
            checks.map((c, i) => (
              <span
                key={i}
                className={`spt-minimal-bar spt-bar--${checkTone(c)}`}
                title={checkTitle(c, c.checkedAt)}
                aria-hidden="true"
              />
            ))
          )}
        </div>
        {monitor.history ? (
          <div
            className="spt-minimal-strip spt-minimal-strip--daily"
            role="img"
            aria-label={`90-day history: ${uptime90dText(monitor.history)}`}
          >
            {daily.length === 0 ? (
              <span className="spt-minimal-bar spt-bar--none" aria-hidden="true" />
            ) : (
              daily.map((d) => (
                <span
                  key={d.date}
                  className={`spt-minimal-bar spt-bar--${dayBucketTone(d.uptime)}`}
                  title={dayBarTitle(d)}
                  aria-hidden="true"
                />
              ))
            )}
          </div>
        ) : null}
      </div>
      <div className="spt-minimal-meta">
        {monitor.history ? <span>{uptime90dText(monitor.history)}</span> : null}
        {monitor.lastCheckedAt ? <span>{lastCheckedText(monitor.lastCheckedAt)}</span> : null}
      </div>
      {editor?.renderMonitorTools?.(monitor)}
    </li>
  );
}

function MinimalMaintenanceNotice({ notice }: { notice: ThemeMaintenanceNotice }) {
  const completed = maintenanceNoticeCompleted(notice);
  return (
    <li className="spt-minimal-incident spt-minimal-maint-notice">
      <div className="spt-minimal-incident-meta">
        <time dateTime={notice.startsAt}>{formatUtcDateTime(notice.startsAt)}</time>
        <span className={`spt-minimal-incident-state ${completed ? "is-resolved" : "is-pending"}`}>
          {completed ? "completed" : "maintenance"}
        </span>
      </div>
      <div className="spt-minimal-incident-body">
        <h3 className="spt-minimal-incident-title">{notice.name}</h3>
        <p className="spt-minimal-incident-msg">Scheduled maintenance</p>
        <p className="spt-minimal-duration">
          {formatUtcWindow(notice.startsAt, notice.endsAt)}
          {notice.resolvedAt
            ? ` · Completed ${formatUtcDateTime(notice.resolvedAt)}`
            : ` · Announced ${formatUtcDateTime(notice.announcedAt)}`}
        </p>
      </div>
    </li>
  );
}

function MinimalIncident({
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
    <li className="spt-minimal-incident">
      <div className="spt-minimal-incident-meta">
        <time dateTime={incident.startedAt}>{formatUtcDateTime(incident.startedAt)}</time>
        <span className={`spt-minimal-incident-state ${ongoing ? "is-ongoing" : "is-resolved"}`}>
          {ongoing ? "Ongoing" : "Resolved"}
        </span>
      </div>
      <div className="spt-minimal-incident-body">
        <h3 className="spt-minimal-incident-title">
          {incident.monitorName}
          {incident.kind === "performance" ? (
            <span className="spt-minimal-kind">performance</span>
          ) : null}
        </h3>
        {incident.message ? <p className="spt-minimal-incident-msg">{incident.message}</p> : null}
        {incident.rootCause ? (
          <div className="spt-root-cause">
            <span className="spt-meta-label">Root cause</span>
            <p>{incident.rootCause}</p>
          </div>
        ) : null}
        {incident.updates.length > 0 ? (
          <ol className="spt-minimal-updates">
            {incident.updates.map((u, idx) => (
              <li key={idx} className={`spt-minimal-update spt-update--${incidentUpdateTone(u.status)}`}>
                <span className="spt-minimal-update-status">{u.status}</span>
                <span className="spt-minimal-update-time">{formatUtcDateTime(u.createdAt)}</span>
                {u.authorName ? <span className="spt-minimal-update-author">{u.authorName}</span> : null}
                <p className="spt-minimal-update-msg">{u.message}</p>
              </li>
            ))}
          </ol>
        ) : null}
        {incident.postmortemPublishedAt ? (
          <div className="spt-postmortem-row">
            <a
              className="spt-minimal-postmortem-link spt-postmortem-link"
              href={preview ? "#" : `${linkBase}/postmortems/${encodeURIComponent(incident.id)}`}
            >
              Read the postmortem <span aria-hidden="true">→</span>
            </a>
            <span className="spt-muted">
              Published {formatUtcDateTime(incident.postmortemPublishedAt)}
            </span>
          </div>
        ) : null}
        <p className="spt-minimal-duration">
          {formatDuration(incidentDuration(incident))}
          {ongoing ? " so far" : ""}
        </p>
      </div>
    </li>
  );
}

/** Editorial minimal theme: typographic, hairline rules, no cards. */
export function MinimalTheme(props: StatusPageThemeProps) {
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

  const logoNode = editor?.renderLogo ? (
    editor.renderLogo("spt-minimal-logo")
  ) : logoUrl ? (
    <img src={logoUrl} alt={name} className="spt-minimal-logo" />
  ) : null;
  const titleNode = editor?.renderTitle ? (
    editor.renderTitle("spt-minimal-title")
  ) : (
    <h1 className="spt-minimal-title">{name || "Untitled page"}</h1>
  );

  const renderGroup = (group: ThemeGroupLayout) => (
    <section
      key={group.id}
      {...editor?.groupProps?.(group)}
      className="spt-minimal-group spt-group-root"
      data-spt-group={group.id}
      aria-labelledby={`spt-minimal-group-${group.id}`}
    >
      <div className="spt-minimal-group-head" {...editor?.groupHeaderProps?.(group)}>
        {editor?.renderGroupTitle ? (
          editor.renderGroupTitle(group, "spt-minimal-group-name")
        ) : (
          <h2 id={`spt-minimal-group-${group.id}`} className="spt-minimal-group-name">
            {group.name}
          </h2>
        )}
        <span className={`spt-minimal-group-status spt-minimal-group-status--${group.status}`}>
          {groupStatusLabel(group.status)}
        </span>
        {editor?.renderGroupTools?.(group)}
      </div>
      <ul className="spt-minimal-list">
        {group.monitors.map((m) => (
          <MinimalMonitor key={m.id} monitor={m} editor={editor} />
        ))}
      </ul>
      {group.monitors.length === 0 ? (
        editor?.renderGroupEmpty ? (
          editor.renderGroupEmpty(group)
        ) : (
          <p className="spt-minimal-empty">No monitors in this group yet.</p>
        )
      ) : null}
    </section>
  );

  return (
    <Root
      {...(preview ? {} : { id: "main-content", tabIndex: -1 })}
      className="spt-minimal"
    >
      <header className="spt-minimal-header">
        <p className="spt-minimal-kicker">Service status</p>
        {logoNode}
        {titleNode}
      </header>

      <section
        className={`spt-minimal-overall spt-minimal-overall--${summary.tone}`}
        aria-label="Overall status"
      >
        <span className="spt-minimal-overall-dot" aria-hidden="true" />
        <div className="spt-minimal-overall-copy">
          <p className="spt-minimal-overall-text" role="status">
            {summary.headline}
          </p>
          {summary.allOk && summary.overall90d !== null ? (
            <p className="spt-minimal-overall-sub">90-day uptime {summary.overall90d}%</p>
          ) : null}
        </div>
        <p className="spt-minimal-overall-count">
          {summary.counts.total} {summary.counts.total === 1 ? "service" : "services"}
        </p>
      </section>

      {announcement?.trim() ? (
        <aside className="spt-minimal-announcement" role="note">
          <span className="spt-minimal-announcement-label">Notice</span>
          <p>{announcement}</p>
        </aside>
      ) : null}

      {editor?.renderBeforeList?.()}

      {props.monitors.length === 0 ? (
        <p className="spt-minimal-empty">
          {editor
            ? "No monitors published yet — add one above."
            : "No monitors published on this page yet."}
        </p>
      ) : (
        <div className="spt-minimal-sections">
          {layout.items.map((item) =>
            item.type === "group" ? (
              renderGroup(item.group)
            ) : (
              <ul key={item.monitor.id} className="spt-minimal-list spt-minimal-list--loose">
                <MinimalMonitor monitor={item.monitor} editor={editor} />
              </ul>
            ),
          )}
        </div>
      )}

      {editor?.renderAfterList?.()}

      {props.showUpcomingMaintenance && (props.upcomingMaintenance?.length ?? 0) > 0 ? (
        <section className="spt-minimal-section" aria-labelledby="spt-minimal-maint-title">
          <h2 id="spt-minimal-maint-title" className="spt-minimal-section-title">
            Scheduled maintenance
          </h2>
          <ul className="spt-minimal-window-list">
            {props.upcomingMaintenance!.map((w) => (
              <li key={w.windowId} className="spt-minimal-window">
                <div className="spt-minimal-window-head">
                  <span className="spt-minimal-window-name">{w.name}</span>
                  {w.recurrence === "weekly" ? (
                    <span className="spt-minimal-chip">weekly</span>
                  ) : null}
                </div>
                <span className="spt-minimal-window-time">
                  {formatUtcWindow(w.startsAt, w.endsAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="spt-minimal-section" aria-labelledby="spt-minimal-incidents-title">
        <h2 id="spt-minimal-incidents-title" className="spt-minimal-section-title">
          Incident &amp; maintenance history
        </h2>
        {timeline.length === 0 ? (
          <p className="spt-minimal-empty">No incidents or maintenance recorded.</p>
        ) : (
          <ol className="spt-minimal-incident-list">
            {timeline.map((entry) =>
              entry.kind === "maintenance" ? (
                <MinimalMaintenanceNotice key={`notice-${entry.notice.id}`} notice={entry.notice} />
              ) : (
                <MinimalIncident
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
          <div className="spt-minimal-pagination">
            {pageNumber > 1 ? (
              <a href={preview ? "#" : `?page=${pageNumber - 1}`}>← Newer</a>
            ) : (
              <span />
            )}
            {incidents?.hasMore ? (
              <a href={preview ? "#" : `?page=${pageNumber + 1}`}>Older →</a>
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
    </Root>
  );
}
