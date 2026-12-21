import {
  buildThemeTimeline,
  checkTitle,
  checkTone,
  classicStatusText,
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

function ClassicMonitor({ monitor, editor }: { monitor: ThemeMonitor; editor?: ThemeEditor }) {
  const status = effectiveMonitorStatus(monitor);
  const checks = monitor.recentChecks;
  const okCount = checks.filter((c) => c.ok).length;
  const daily = monitor.history?.daily ?? [];
  const displayName = effectiveMonitorName(monitor);
  const description = effectiveMonitorDescription(monitor);
  return (
    <li
      {...editor?.monitorProps?.(monitor)}
      className="spt-classic-row spt-monitor"
      data-spt-monitor={monitor.id}
      data-spt-status={status}
    >
      {editor?.renderMonitorBefore?.(monitor)}
      <div className="spt-classic-row-top">
        <span className="spt-classic-name">{displayName}</span>
        <span className={`spt-badge spt-badge--${status}`}>{classicStatusText(monitor)}</span>
        <span className="spt-classic-uptime">{uptime24hText(monitor)}</span>
      </div>
      {description ? <p className="spt-classic-desc">{description}</p> : null}
      <div
        className="spt-classic-bars"
        role="img"
        aria-label={
          checks.length === 0 ? "No recent checks" : `Recent checks: ${okCount} of ${checks.length} successful`
        }
      >
        {checks.length === 0 ? (
          <div className="spt-classic-bar spt-bar--none" aria-hidden="true" />
        ) : (
          checks.map((c, i) => (
            <div
              key={i}
              className={`spt-classic-bar spt-bar--${checkTone(c)}`}
              title={checkTitle(c, c.checkedAt)}
              aria-hidden="true"
            />
          ))
        )}
      </div>
      {monitor.history ? (
        <>
          <div
            className="spt-classic-bars spt-classic-bars90"
            role="img"
            aria-label={`90-day history: ${uptime90dText(monitor.history)}`}
          >
            {daily.length === 0 ? (
              <div className="spt-classic-bar spt-bar--none" aria-hidden="true" />
            ) : (
              daily.map((d) => (
                <div
                  key={d.date}
                  className={`spt-classic-bar spt-bar--${dayBucketTone(d.uptime)}`}
                  title={dayBarTitle(d)}
                  aria-hidden="true"
                />
              ))
            )}
          </div>
          <div className="spt-muted spt-classic-last">{uptime90dText(monitor.history)}</div>
        </>
      ) : null}
      <div className="spt-muted spt-classic-last">{lastCheckedText(monitor.lastCheckedAt)}</div>
      {editor?.renderMonitorTools?.(monitor)}
    </li>
  );
}

function ClassicMaintenanceNotice({ notice }: { notice: ThemeMaintenanceNotice }) {
  const completed = maintenanceNoticeCompleted(notice);
  return (
    <li className="spt-classic-incident spt-classic-maint-notice">
      <div className="spt-classic-row-top">
        <span className="spt-classic-name">{notice.name}</span>
        {completed ? (
          <span className="spt-badge spt-badge--up">completed</span>
        ) : (
          <span className="spt-badge spt-badge--maintenance">maintenance</span>
        )}
      </div>
      <div className="spt-classic-incident-msg">Scheduled maintenance</div>
      <div className="spt-muted spt-classic-last">
        {formatUtcWindow(notice.startsAt, notice.endsAt)}
        {notice.resolvedAt
          ? ` · Completed ${formatUtcDateTime(notice.resolvedAt)}`
          : ` · Announced ${formatUtcDateTime(notice.announcedAt)}`}
      </div>
    </li>
  );
}

function ClassicIncident({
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
    <li className="spt-classic-incident">
      <div className="spt-classic-row-top">
        <span className="spt-classic-name">{incident.monitorName}</span>
        {incident.kind === "performance" ? (
          <span className="spt-badge spt-badge--degraded">performance</span>
        ) : null}
        {ongoing ? (
          <span className="spt-badge spt-badge--down">ongoing</span>
        ) : (
          <span className="spt-badge spt-badge--up">resolved</span>
        )}
      </div>
      {incident.message ? <div className="spt-classic-incident-msg">{incident.message}</div> : null}
      {incident.rootCause ? (
        <div className="spt-root-cause">
          <span className="spt-meta-label">Root cause</span>
          <p>{incident.rootCause}</p>
        </div>
      ) : null}
      {incident.updates.length > 0 ? (
        <ol className="spt-classic-updates">
          {incident.updates.map((u, idx) => (
            <li key={idx} className="spt-classic-update">
              <span className={`spt-update-chip spt-update-chip--${incidentUpdateTone(u.status)}`}>
                {u.status}
              </span>
              <span className="spt-classic-update-time">{formatUtcDateTime(u.createdAt)}</span>
              {u.authorName ? <span className="spt-classic-update-author">{u.authorName}</span> : null}
              <div className="spt-classic-update-msg">{u.message}</div>
            </li>
          ))}
        </ol>
      ) : null}
      {incident.postmortemPublishedAt ? (
        <div className="spt-postmortem-row">
          <a
            className="spt-classic-postmortem-link spt-postmortem-link"
            href={preview ? "#" : `${linkBase}/postmortems/${encodeURIComponent(incident.id)}`}
          >
            Read the postmortem <span aria-hidden="true">→</span>
          </a>
          <span className="spt-muted">
            Published {formatUtcDateTime(incident.postmortemPublishedAt)}
          </span>
        </div>
      ) : null}
      <div className="spt-muted spt-classic-last">
        {formatUtcDateTime(incident.startedAt)} →{" "}
        {incident.resolvedAt ? formatUtcDateTime(incident.resolvedAt) : "ongoing"} ·{" "}
        {formatDuration(incidentDuration(incident))}
      </div>
    </li>
  );
}

/** Default theme: the original StaysGreen status page, refactored verbatim. */
export function ClassicTheme(props: StatusPageThemeProps) {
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
    editor.renderLogo("spt-classic-logo")
  ) : logoUrl ? (
    <img src={logoUrl} alt={name} className="spt-classic-logo" />
  ) : null;
  const titleNode = editor?.renderTitle ? (
    editor.renderTitle("spt-classic-title")
  ) : (
    <h1 className="spt-classic-title">{name || "Untitled page"}</h1>
  );

  const renderGroup = (group: ThemeGroupLayout) => (
    <li
      key={group.id}
      {...editor?.groupProps?.(group)}
      className="spt-classic-group spt-group-root"
      data-spt-group={group.id}
    >
      <div className="spt-classic-group-head" {...editor?.groupHeaderProps?.(group)}>
        {editor?.renderGroupTitle ? (
          editor.renderGroupTitle(group, "spt-classic-group-name")
        ) : (
          <h3 className="spt-classic-group-name">{group.name}</h3>
        )}
        <span className={`spt-badge spt-badge--${group.status}`}>
          {groupStatusLabel(group.status)}
        </span>
        {editor?.renderGroupTools?.(group)}
      </div>
      <ul className="spt-classic-group-list">
        {group.monitors.map((m) => (
          <ClassicMonitor key={m.id} monitor={m} editor={editor} />
        ))}
      </ul>
      {group.monitors.length === 0 ? (
        editor?.renderGroupEmpty ? (
          editor.renderGroupEmpty(group)
        ) : (
          <p className="spt-muted spt-classic-group-empty">No monitors in this group yet.</p>
        )
      ) : null}
    </li>
  );

  return (
    <Root
      {...(preview ? {} : { id: "main-content", tabIndex: -1 })}
      className="spt-classic"
    >
      <header className="spt-classic-header">
        {logoNode}
        {titleNode}
      </header>

      <div className={`spt-classic-banner spt-classic-banner--${summary.tone}`} role="status">
        {summary.headline}
        {summary.allOk && summary.overall90d !== null ? (
          <span className="spt-classic-banner-sub">90-day uptime {summary.overall90d}%</span>
        ) : null}
      </div>

      {announcement?.trim() ? (
        <div className="spt-classic-announcement" role="note">
          {announcement}
        </div>
      ) : null}

      {editor?.renderBeforeList?.()}

      {props.monitors.length === 0 ? (
        <p className="spt-muted spt-classic-empty">
          {editor
            ? "No monitors published yet — add one above."
            : "No monitors published on this page yet."}
        </p>
      ) : (
        <ul className="spt-classic-list">
          {layout.items.map((item) =>
            item.type === "group" ? (
              renderGroup(item.group)
            ) : (
              <ClassicMonitor key={item.monitor.id} monitor={item.monitor} editor={editor} />
            ),
          )}
        </ul>
      )}

      {editor?.renderAfterList?.()}

      {props.showUpcomingMaintenance && (props.upcomingMaintenance?.length ?? 0) > 0 ? (
        <section className="spt-classic-upcoming" aria-labelledby="spt-classic-maint-title">
          <h2 id="spt-classic-maint-title" className="spt-classic-section-title">
            Scheduled maintenance
          </h2>
          <ul className="spt-classic-window-list">
            {props.upcomingMaintenance!.map((w) => (
              <li key={w.windowId} className="spt-classic-window">
                <div className="spt-classic-row-top">
                  <span className="spt-classic-name">{w.name}</span>
                  {w.recurrence === "weekly" ? <span className="spt-chip">weekly</span> : null}
                </div>
                <div className="spt-muted spt-classic-last">
                  {formatUtcWindow(w.startsAt, w.endsAt)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="spt-classic-incidents" aria-labelledby="spt-classic-incidents-title">
        <h2 id="spt-classic-incidents-title" className="spt-classic-section-title">
          Incident &amp; maintenance history
        </h2>
        {timeline.length === 0 ? (
          <p className="spt-muted">No incidents or maintenance recorded.</p>
        ) : (
          <ul className="spt-classic-incident-list">
            {timeline.map((entry) =>
              entry.kind === "maintenance" ? (
                <ClassicMaintenanceNotice key={`notice-${entry.notice.id}`} notice={entry.notice} />
              ) : (
                <ClassicIncident
                  key={entry.incident.id}
                  incident={entry.incident}
                  linkBase={linkBase}
                  preview={preview}
                />
              ),
            )}
          </ul>
        )}
        {incidentItems.length > 0 && (pageNumber > 1 || incidents?.hasMore) ? (
          <div className="spt-classic-pagination">
            {pageNumber > 1 ? (
              <a
                className="spt-classic-page-link"
                href={preview ? "#" : `?page=${pageNumber - 1}`}
              >
                ← Newer
              </a>
            ) : (
              <span />
            )}
            {incidents?.hasMore ? (
              <a
                className="spt-classic-page-link"
                href={preview ? "#" : `?page=${pageNumber + 1}`}
              >
                Older →
              </a>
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
