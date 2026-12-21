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

function WarmMonitor({ monitor, editor }: { monitor: ThemeMonitor; editor?: ThemeEditor }) {
  const status = effectiveMonitorStatus(monitor);
  const checks = monitor.recentChecks;
  const okCount = checks.filter((c) => c.ok).length;
  const daily = monitor.history?.daily ?? [];
  const displayName = effectiveMonitorName(monitor);
  const description = effectiveMonitorDescription(monitor);
  return (
    <li
      {...editor?.monitorProps?.(monitor)}
      className="spt-warm-monitor spt-monitor"
      data-spt-monitor={monitor.id}
      data-spt-status={status}
    >
      {editor?.renderMonitorBefore?.(monitor)}
      <div className="spt-warm-monitor-head">
        <h3 className="spt-warm-name">{displayName}</h3>
        <span className={`spt-warm-status spt-warm-status--${status}`}>
          <span className="spt-warm-status-dot" aria-hidden="true" />
          {statusLabel(status)}
        </span>
      </div>
      {description ? <p className="spt-warm-desc">{description}</p> : null}
      <div className="spt-warm-monitor-stats">
        <span className="spt-warm-uptime">{uptime24hText(monitor)}</span>
        {monitor.history ? <span>{uptime90dText(monitor.history)}</span> : null}
      </div>
      <div
        className="spt-warm-bars"
        role="img"
        aria-label={
          checks.length === 0
            ? "No recent checks"
            : `Recent checks: ${okCount} of ${checks.length} successful`
        }
      >
        {checks.length === 0 ? (
          <span className="spt-warm-bar spt-bar--none" aria-hidden="true" />
        ) : (
          checks.map((c, i) => (
            <span
              key={i}
              className={`spt-warm-bar spt-bar--${checkTone(c)}`}
              title={checkTitle(c, c.checkedAt)}
              aria-hidden="true"
            />
          ))
        )}
      </div>
      {monitor.history ? (
        <div
          className="spt-warm-bars spt-warm-bars--daily"
          role="img"
          aria-label={`90-day history: ${uptime90dText(monitor.history)}`}
        >
          {daily.length === 0 ? (
            <span className="spt-warm-bar spt-bar--none" aria-hidden="true" />
          ) : (
            daily.map((d) => (
              <span
                key={d.date}
                className={`spt-warm-bar spt-bar--${dayBucketTone(d.uptime)}`}
                title={dayBarTitle(d)}
                aria-hidden="true"
              />
            ))
          )}
        </div>
      ) : null}
      {monitor.lastCheckedAt ? (
        <p className="spt-warm-meta">{lastCheckedText(monitor.lastCheckedAt)}</p>
      ) : null}
      {editor?.renderMonitorTools?.(monitor)}
    </li>
  );
}

function WarmMaintenanceNotice({ notice }: { notice: ThemeMaintenanceNotice }) {
  const completed = maintenanceNoticeCompleted(notice);
  return (
    <li className="spt-warm-incident spt-warm-maint-notice">
      <div className="spt-warm-incident-head">
        <h3 className="spt-warm-incident-name">{notice.name}</h3>
        <span className={`spt-warm-status ${completed ? "spt-warm-status--up" : "spt-warm-status--maintenance"}`}>
          <span className="spt-warm-status-dot" aria-hidden="true" />
          {completed ? "completed" : "maintenance"}
        </span>
      </div>
      <p className="spt-warm-incident-msg">Scheduled maintenance</p>
      <p className="spt-warm-incident-meta">
        {formatUtcWindow(notice.startsAt, notice.endsAt)}
        {notice.resolvedAt
          ? ` · Completed ${formatUtcDateTime(notice.resolvedAt)}`
          : ` · Announced ${formatUtcDateTime(notice.announcedAt)}`}
      </p>
    </li>
  );
}

function WarmIncident({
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
    <li className="spt-warm-incident">
      <div className="spt-warm-incident-head">
        <h3 className="spt-warm-incident-name">{incident.monitorName}</h3>
        <span className="spt-warm-incident-badges">
          {incident.kind === "performance" ? (
            <span className="spt-warm-status spt-warm-status--degraded">
              <span className="spt-warm-status-dot" aria-hidden="true" />
              performance
            </span>
          ) : null}
          <span className={`spt-warm-status ${ongoing ? "spt-warm-status--down" : "spt-warm-status--up"}`}>
            <span className="spt-warm-status-dot" aria-hidden="true" />
            {ongoing ? "Ongoing" : "Resolved"}
          </span>
        </span>
      </div>
      {incident.message ? <p className="spt-warm-incident-msg">{incident.message}</p> : null}
      {incident.rootCause ? (
        <div className="spt-root-cause">
          <span className="spt-meta-label">Root cause</span>
          <p>{incident.rootCause}</p>
        </div>
      ) : null}
      {incident.updates.length > 0 ? (
        <ol className="spt-warm-updates">
          {incident.updates.map((u, idx) => (
            <li key={idx} className={`spt-warm-update spt-update--${incidentUpdateTone(u.status)}`}>
              <span className="spt-warm-update-chip">{u.status}</span>
              <span className="spt-warm-update-time">{formatUtcDateTime(u.createdAt)}</span>
              {u.authorName ? <span className="spt-warm-update-author">{u.authorName}</span> : null}
              <p className="spt-warm-update-msg">{u.message}</p>
            </li>
          ))}
        </ol>
      ) : null}
      {incident.postmortemPublishedAt ? (
        <div className="spt-postmortem-row">
          <a
            className="spt-warm-postmortem-link spt-postmortem-link"
            href={preview ? "#" : `${linkBase}/postmortems/${encodeURIComponent(incident.id)}`}
          >
            Read the postmortem <span aria-hidden="true">→</span>
          </a>
          <span className="spt-muted">
            Published {formatUtcDateTime(incident.postmortemPublishedAt)}
          </span>
        </div>
      ) : null}
      <p className="spt-warm-incident-meta">
        {formatUtcDateTime(incident.startedAt)} →{" "}
        {incident.resolvedAt ? formatUtcDateTime(incident.resolvedAt) : "ongoing"} ·{" "}
        {formatDuration(incidentDuration(incident))}
      </p>
    </li>
  );
}

/** Aurora theme: warm gradient canvas, soft rounded cards, pill statuses. */
export function WarmTheme(props: StatusPageThemeProps) {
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
    editor.renderLogo("spt-warm-logo")
  ) : logoUrl ? (
    <img src={logoUrl} alt={name} className="spt-warm-logo" />
  ) : null;
  const titleNode = editor?.renderTitle ? (
    editor.renderTitle("spt-warm-title")
  ) : (
    <h1 className="spt-warm-title">{name || "Untitled page"}</h1>
  );

  const blocks: Array<
    { type: "group"; group: ThemeGroupLayout } | { type: "monitors"; monitors: ThemeMonitor[] }
  > = [];
  for (const item of layout.items) {
    if (item.type === "group") blocks.push({ type: "group", group: item.group });
    else {
      const last = blocks[blocks.length - 1];
      if (last?.type === "monitors") last.monitors.push(item.monitor);
      else blocks.push({ type: "monitors", monitors: [item.monitor] });
    }
  }

  return (
    <Root
      {...(preview ? {} : { id: "main-content", tabIndex: -1 })}
      className="spt-warm"
    >
      <div className="spt-warm-glow spt-warm-glow--a" aria-hidden="true" />
      <div className="spt-warm-glow spt-warm-glow--b" aria-hidden="true" />
      <div className="spt-warm-inner">
        <header className="spt-warm-header">
          {logoNode}
          {titleNode}
          <div className={`spt-warm-hero spt-warm-hero--${summary.tone}`}>
            <span className="spt-warm-hero-pill" role="status">
              <span className="spt-warm-hero-dot" aria-hidden="true" />
              {summary.headline}
            </span>
            {summary.allOk && summary.overall90d !== null ? (
              <p className="spt-warm-hero-sub">
                90-day uptime <strong>{summary.overall90d}%</strong>
              </p>
            ) : null}
            <div className="spt-warm-hero-counts">
              <span>
                <strong>{summary.counts.up}</strong> operational
              </span>
              <span>
                <strong>{summary.counts.down}</strong> down
              </span>
              <span>
                <strong>{summary.counts.maintenance}</strong> maintenance
              </span>
              {summary.counts.degraded > 0 ? (
                <span>
                  <strong>{summary.counts.degraded}</strong> degraded
                </span>
              ) : null}
            </div>
          </div>
        </header>

        {announcement?.trim() ? (
          <div className="spt-warm-announcement" role="note">
            <span className="spt-warm-announcement-label">A note from the team</span>
            <p>{announcement}</p>
          </div>
        ) : null}

        {editor?.renderBeforeList?.()}

        {props.monitors.length === 0 ? (
          <p className="spt-warm-empty">
            {editor
              ? "No monitors published yet — add one above."
              : "No monitors published on this page yet."}
          </p>
        ) : (
          <div className="spt-warm-sections">
            {blocks.map((block) =>
              block.type === "group" ? (
                <section
                  key={block.group.id}
                  {...editor?.groupProps?.(block.group)}
                  className="spt-warm-section spt-group-root"
                  data-spt-group={block.group.id}
                  aria-labelledby={`spt-warm-group-${block.group.id}`}
                >
                  <div className="spt-warm-section-head" {...editor?.groupHeaderProps?.(block.group)}>
                    {editor?.renderGroupTitle ? (
                      editor.renderGroupTitle(block.group, "spt-warm-group-name")
                    ) : (
                      <h2 id={`spt-warm-group-${block.group.id}`} className="spt-warm-group-name">
                        {block.group.name}
                      </h2>
                    )}
                    <span className={`spt-warm-group-status spt-warm-group-status--${block.group.status}`}>
                      {groupStatusLabel(block.group.status)}
                    </span>
                    {editor?.renderGroupTools?.(block.group)}
                  </div>
                  <ul className="spt-warm-list">
                    {block.group.monitors.map((m) => (
                      <WarmMonitor key={m.id} monitor={m} editor={editor} />
                    ))}
                  </ul>
                  {block.group.monitors.length === 0 ? (
                    editor?.renderGroupEmpty ? (
                      editor.renderGroupEmpty(block.group)
                    ) : (
                      <p className="spt-warm-empty">No monitors in this group yet.</p>
                    )
                  ) : null}
                </section>
              ) : (
                <div key={block.monitors[0]!.id} className="spt-warm-section spt-warm-section--plain">
                  <ul className="spt-warm-list">
                    {block.monitors.map((m) => (
                      <WarmMonitor key={m.id} monitor={m} editor={editor} />
                    ))}
                  </ul>
                </div>
              ),
            )}
          </div>
        )}

        {editor?.renderAfterList?.()}

        {props.showUpcomingMaintenance && (props.upcomingMaintenance?.length ?? 0) > 0 ? (
          <section className="spt-warm-section" aria-labelledby="spt-warm-maint-title">
            <h2 id="spt-warm-maint-title" className="spt-warm-section-title">
              Scheduled maintenance
            </h2>
            <ul className="spt-warm-window-list">
              {props.upcomingMaintenance!.map((w) => (
                <li key={w.windowId} className="spt-warm-window">
                  <div className="spt-warm-window-head">
                    <span className="spt-warm-window-name">{w.name}</span>
                    {w.recurrence === "weekly" ? (
                      <span className="spt-warm-chip">weekly</span>
                    ) : null}
                  </div>
                  <span className="spt-warm-window-time">
                    {formatUtcWindow(w.startsAt, w.endsAt)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="spt-warm-section" aria-labelledby="spt-warm-incidents-title">
          <h2 id="spt-warm-incidents-title" className="spt-warm-section-title">
            Incident &amp; maintenance history
          </h2>
          {timeline.length === 0 ? (
            <p className="spt-warm-empty">No incidents or maintenance recorded.</p>
          ) : (
            <ul className="spt-warm-incident-list">
              {timeline.map((entry) =>
                entry.kind === "maintenance" ? (
                  <WarmMaintenanceNotice key={`notice-${entry.notice.id}`} notice={entry.notice} />
                ) : (
                  <WarmIncident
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
            <div className="spt-warm-pagination">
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
      </div>
    </Root>
  );
}
