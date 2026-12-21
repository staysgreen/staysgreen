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

function CardsMonitor({ monitor, editor }: { monitor: ThemeMonitor; editor?: ThemeEditor }) {
  const status = effectiveMonitorStatus(monitor);
  const checks = monitor.recentChecks;
  const okCount = checks.filter((c) => c.ok).length;
  const daily = monitor.history?.daily ?? [];
  const displayName = effectiveMonitorName(monitor);
  const description = effectiveMonitorDescription(monitor);
  return (
    <li
      {...editor?.monitorProps?.(monitor)}
      className="spt-cards-card spt-monitor"
      data-spt-monitor={monitor.id}
      data-spt-status={status}
    >
      {editor?.renderMonitorBefore?.(monitor)}
      <div className="spt-cards-card-head">
        <h3 className="spt-cards-name">{displayName}</h3>
        <span className={`spt-cards-status spt-cards-status--${status}`}>
          <span className="spt-cards-status-dot" aria-hidden="true" />
          {statusLabel(status)}
        </span>
      </div>
      {description ? <p className="spt-cards-desc">{description}</p> : null}
      <div className="spt-cards-card-metric">
        <span className="spt-cards-card-uptime">{uptime24hText(monitor)}</span>
        {monitor.history ? (
          <span className="spt-cards-card-uptime90">{uptime90dText(monitor.history)}</span>
        ) : null}
      </div>
      <div
        className="spt-cards-bars"
        role="img"
        aria-label={
          checks.length === 0
            ? "No recent checks"
            : `Recent checks: ${okCount} of ${checks.length} successful`
        }
      >
        {checks.length === 0 ? (
          <span className="spt-cards-bar spt-bar--none" aria-hidden="true" />
        ) : (
          checks.map((c, i) => (
            <span
              key={i}
              className={`spt-cards-bar spt-bar--${checkTone(c)}`}
              title={checkTitle(c, c.checkedAt)}
              aria-hidden="true"
            />
          ))
        )}
      </div>
      {monitor.history ? (
        <div
          className="spt-cards-bars spt-cards-bars--daily"
          role="img"
          aria-label={`90-day history: ${uptime90dText(monitor.history)}`}
        >
          {daily.length === 0 ? (
            <span className="spt-cards-bar spt-bar--none" aria-hidden="true" />
          ) : (
            daily.map((d) => (
              <span
                key={d.date}
                className={`spt-cards-bar spt-bar--${dayBucketTone(d.uptime)}`}
                title={dayBarTitle(d)}
                aria-hidden="true"
              />
            ))
          )}
        </div>
      ) : null}
      <div className="spt-cards-card-meta">
        {monitor.lastCheckedAt ? <span>{lastCheckedText(monitor.lastCheckedAt)}</span> : null}
      </div>
      {editor?.renderMonitorTools?.(monitor)}
    </li>
  );
}

function CardsMaintenanceNotice({ notice }: { notice: ThemeMaintenanceNotice }) {
  const completed = maintenanceNoticeCompleted(notice);
  return (
    <li className="spt-cards-incident spt-cards-maint-notice">
      <div className="spt-cards-incident-head">
        <h3 className="spt-cards-incident-name">{notice.name}</h3>
        <span className={`spt-cards-status ${completed ? "spt-cards-status--up" : "spt-cards-status--maintenance"}`}>
          <span className="spt-cards-status-dot" aria-hidden="true" />
          {completed ? "completed" : "maintenance"}
        </span>
      </div>
      <p className="spt-cards-incident-msg">Scheduled maintenance</p>
      <p className="spt-cards-incident-meta">
        {formatUtcWindow(notice.startsAt, notice.endsAt)}
        {notice.resolvedAt
          ? ` · Completed ${formatUtcDateTime(notice.resolvedAt)}`
          : ` · Announced ${formatUtcDateTime(notice.announcedAt)}`}
      </p>
    </li>
  );
}

function CardsIncident({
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
    <li className="spt-cards-incident">
      <div className="spt-cards-incident-head">
        <h3 className="spt-cards-incident-name">{incident.monitorName}</h3>
        <span className="spt-cards-incident-badges">
          {incident.kind === "performance" ? (
            <span className="spt-cards-status spt-cards-status--degraded">
              <span className="spt-cards-status-dot" aria-hidden="true" />
              performance
            </span>
          ) : null}
          <span className={`spt-cards-status ${ongoing ? "spt-cards-status--down" : "spt-cards-status--up"}`}>
            <span className="spt-cards-status-dot" aria-hidden="true" />
            {ongoing ? "Ongoing" : "Resolved"}
          </span>
        </span>
      </div>
      {incident.message ? <p className="spt-cards-incident-msg">{incident.message}</p> : null}
      {incident.rootCause ? (
        <div className="spt-root-cause">
          <span className="spt-meta-label">Root cause</span>
          <p>{incident.rootCause}</p>
        </div>
      ) : null}
      {incident.updates.length > 0 ? (
        <ol className="spt-cards-updates">
          {incident.updates.map((u, idx) => (
            <li key={idx} className={`spt-cards-update spt-update--${incidentUpdateTone(u.status)}`}>
              <span className="spt-cards-update-status">{u.status}</span>
              <span className="spt-cards-update-time">{formatUtcDateTime(u.createdAt)}</span>
              {u.authorName ? <span className="spt-cards-update-author">{u.authorName}</span> : null}
              <p className="spt-cards-update-msg">{u.message}</p>
            </li>
          ))}
        </ol>
      ) : null}
      {incident.postmortemPublishedAt ? (
        <div className="spt-postmortem-row">
          <a
            className="spt-cards-postmortem-link spt-postmortem-link"
            href={preview ? "#" : `${linkBase}/postmortems/${encodeURIComponent(incident.id)}`}
          >
            Read the postmortem <span aria-hidden="true">→</span>
          </a>
          <span className="spt-muted">
            Published {formatUtcDateTime(incident.postmortemPublishedAt)}
          </span>
        </div>
      ) : null}
      <p className="spt-cards-incident-meta">
        {formatUtcDateTime(incident.startedAt)} →{" "}
        {incident.resolvedAt ? formatUtcDateTime(incident.resolvedAt) : "ongoing"} ·{" "}
        {formatDuration(incidentDuration(incident))}
      </p>
    </li>
  );
}

/** Bento theme: bold hero summary + responsive grid of monitor cards. */
export function CardsTheme(props: StatusPageThemeProps) {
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
  const pillText =
    summary.tone === "down"
      ? "Service issues"
      : summary.tone === "degraded"
        ? "Degraded performance"
        : summary.tone === "maintenance"
          ? "Maintenance"
          : "All operational";

  const logoNode = editor?.renderLogo ? (
    editor.renderLogo("spt-cards-logo")
  ) : logoUrl ? (
    <img src={logoUrl} alt={name} className="spt-cards-logo" />
  ) : null;
  const titleNode = editor?.renderTitle ? (
    editor.renderTitle("spt-cards-title")
  ) : (
    <h1 className="spt-cards-title">{name || "Untitled page"}</h1>
  );

  const blocks: Array<
    { type: "group"; group: ThemeGroupLayout } | { type: "monitors"; monitors: ThemeMonitor[] }
  > = [];
  for (const item of layout.items) {
    if (item.type === "group") {
      blocks.push({ type: "group", group: item.group });
    } else {
      const last = blocks[blocks.length - 1];
      if (last?.type === "monitors") last.monitors.push(item.monitor);
      else blocks.push({ type: "monitors", monitors: [item.monitor] });
    }
  }

  return (
    <Root
      {...(preview ? {} : { id: "main-content", tabIndex: -1 })}
      className="spt-cards"
    >
      <header className="spt-cards-topbar">
        <div className="spt-cards-brand">
          {logoNode}
          {titleNode}
        </div>
        <span className={`spt-cards-pill spt-cards-pill--${summary.tone}`}>
          <span className="spt-cards-pill-dot" aria-hidden="true" />
          {pillText}
        </span>
      </header>

      <section
        className={`spt-cards-hero spt-cards-hero--${summary.tone}`}
        aria-label="Overall status"
      >
        <div className="spt-cards-hero-main">
          <p className="spt-cards-eyebrow">Current status</p>
          <h2 className="spt-cards-hero-title" role="status">
            {summary.headline}
          </h2>
          <div className="spt-cards-hero-stats">
            <span className="spt-cards-stat">
              <strong>{summary.counts.up}</strong> operational
            </span>
            <span className="spt-cards-stat">
              <strong>{summary.counts.down}</strong> down
            </span>
            <span className="spt-cards-stat">
              <strong>{summary.counts.maintenance}</strong> maintenance
            </span>
            {summary.counts.degraded > 0 ? (
              <span className="spt-cards-stat">
                <strong>{summary.counts.degraded}</strong> degraded
              </span>
            ) : null}
          </div>
        </div>
        <div className="spt-cards-hero-metric">
          <span className="spt-cards-metric-label">90-day uptime</span>
          <span className="spt-cards-metric-value">
            {summary.overall90d !== null ? `${summary.overall90d}%` : "—"}
          </span>
          <span className="spt-cards-metric-sub">
            {summary.counts.total} {summary.counts.total === 1 ? "service" : "services"} monitored
          </span>
        </div>
      </section>

      {announcement?.trim() ? (
        <div className="spt-cards-announcement" role="note">
          <span className="spt-cards-announcement-label">Announcement</span>
          <p>{announcement}</p>
        </div>
      ) : null}

      {editor?.renderBeforeList?.()}

      {props.monitors.length === 0 ? (
        <p className="spt-cards-empty">
          {editor
            ? "No monitors published yet — add one above."
            : "No monitors published on this page yet."}
        </p>
      ) : (
        <div className="spt-cards-sections">
          {blocks.map((block) =>
            block.type === "group" ? (
              <section
                key={block.group.id}
                {...editor?.groupProps?.(block.group)}
                className="spt-cards-group spt-group-root"
                data-spt-group={block.group.id}
                aria-labelledby={`spt-cards-group-${block.group.id}`}
              >
                <div className="spt-cards-group-head" {...editor?.groupHeaderProps?.(block.group)}>
                  {editor?.renderGroupTitle ? (
                    editor.renderGroupTitle(block.group, "spt-cards-group-name")
                  ) : (
                    <h2 id={`spt-cards-group-${block.group.id}`} className="spt-cards-group-name">
                      {block.group.name}
                    </h2>
                  )}
                  <span className={`spt-cards-group-status spt-cards-group-status--${block.group.status}`}>
                    {groupStatusLabel(block.group.status)}
                  </span>
                  {editor?.renderGroupTools?.(block.group)}
                </div>
                <ul className="spt-cards-grid">
                  {block.group.monitors.map((m) => (
                    <CardsMonitor key={m.id} monitor={m} editor={editor} />
                  ))}
                </ul>
                {block.group.monitors.length === 0 ? (
                  editor?.renderGroupEmpty ? (
                    editor.renderGroupEmpty(block.group)
                  ) : (
                    <p className="spt-cards-empty">No monitors in this group yet.</p>
                  )
                ) : null}
              </section>
            ) : (
              <ul key={block.monitors[0]!.id} className="spt-cards-grid">
                {block.monitors.map((m) => (
                  <CardsMonitor key={m.id} monitor={m} editor={editor} />
                ))}
              </ul>
            ),
          )}
        </div>
      )}

      {editor?.renderAfterList?.()}

      {props.showUpcomingMaintenance && (props.upcomingMaintenance?.length ?? 0) > 0 ? (
        <section className="spt-cards-section" aria-labelledby="spt-cards-maint-title">
          <h2 id="spt-cards-maint-title" className="spt-cards-section-title">
            Scheduled maintenance
          </h2>
          <ul className="spt-cards-window-grid">
            {props.upcomingMaintenance!.map((w) => (
              <li key={w.windowId} className="spt-cards-window">
                <div className="spt-cards-window-head">
                  <span className="spt-cards-window-name">{w.name}</span>
                  {w.recurrence === "weekly" ? (
                    <span className="spt-cards-chip">weekly</span>
                  ) : null}
                </div>
                <span className="spt-cards-window-time">
                  {formatUtcWindow(w.startsAt, w.endsAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="spt-cards-section" aria-labelledby="spt-cards-incidents-title">
        <h2 id="spt-cards-incidents-title" className="spt-cards-section-title">
          Incident &amp; maintenance history
        </h2>
        {timeline.length === 0 ? (
          <p className="spt-cards-empty">No incidents or maintenance recorded.</p>
        ) : (
          <ul className="spt-cards-incident-grid">
            {timeline.map((entry) =>
              entry.kind === "maintenance" ? (
                <CardsMaintenanceNotice key={`notice-${entry.notice.id}`} notice={entry.notice} />
              ) : (
                <CardsIncident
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
          <div className="spt-cards-pagination">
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
