"use client";

import { Fragment, useRef, useState } from "react";
import { GripVertical, ImagePlus, Pencil, Plus, Trash2, X } from "lucide-react";
import type { CSSProperties } from "react";
import {
  deriveGroupStatus,
  groupStatusClass,
  groupStatusLabel,
  type GroupStatus,
} from "./helpers";
import "./sp-preview.css";

export interface PublicCheck {
  ok: boolean;
  slow?: boolean;
  checkedAt: string;
}

export interface PublicMonitor {
  id: string;
  name: string;
  status: string;
  /** Optional public display name override (blank/null falls back to name). */
  displayName?: string | null;
  /** Optional short public description override. */
  description?: string | null;
  /** Component group this monitor renders under (null/absent = ungrouped). */
  groupId?: string | null;
  /** Position in the page's shared group/monitor ordering. */
  position?: number;
  /** True while an active maintenance window silences this monitor. */
  isInMaintenance?: boolean;
  uptime24h: number | null;
  lastCheckedAt: string | null;
  recentChecks: PublicCheck[];
}

/** Component group as served by the public endpoint (display order). */
export interface PublicGroup {
  id: string;
  name: string;
  monitorIds: string[];
  /** Position in the page's shared group/monitor ordering. */
  position?: number;
}

/** Shape returned by GET /v1/public/status-pages/:slug */
export interface PublicPage {
  slug: string;
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  /** Info banner text; null/empty = hidden. */
  announcement?: string | null;
  /** Whether the public page lists upcoming maintenance windows. */
  showUpcomingMaintenance?: boolean;
  upcomingMaintenance?: PreviewWindow[];
  monitors: PublicMonitor[];
  groups?: PublicGroup[];
}

/** One projected future maintenance occurrence (matches the API payload). */
export interface PreviewWindow {
  windowId: string;
  name: string;
  startsAt: string;
  endsAt: string;
  recurrence: string;
}

export interface PreviewMonitor {
  id: string;
  name: string;
  /** Optional public display-name override being edited in the designer. */
  displayName?: string | null;
  /** Optional public description override being edited in the designer. */
  description?: string | null;
  status: string;
  /** True while an active maintenance window silences this monitor. */
  isInMaintenance?: boolean;
  /** Component group assignment (null/absent = ungrouped). */
  groupId?: string | null;
  /** Real uptime text when public data exists, else null → "no data yet" */
  uptime: string | null;
  /** Real checks when public data exists, else null → synthesized bars */
  checks: Array<{ ok: boolean; slow?: boolean }> | null;
}

export interface PreviewGroup {
  id: string;
  name: string;
}

/** Deterministic placeholder bars for monitors without real check data. */
function synthesizedChecks(id: string, status: string): Array<{ ok: boolean; slow?: boolean }> {
  if (status === "pending" || status === "paused") return [];
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const checks: Array<{ ok: boolean; slow?: boolean }> = [];
  for (let i = 0; i < 30; i++) {
    h = (h * 1103515245 + 12345) >>> 0;
    checks.push({ ok: (h >>> 16) % 100 > 3 });
  }
  return checks;
}

function statusBadge(status: string, isInMaintenance?: boolean) {
  if (isInMaintenance || status === "maintenance") {
    return <span className="sp-badge sp-maintenance">maintenance</span>;
  }
  const cls =
    status === "up" ? "ok" : status === "down" ? "down" : status === "degraded" ? "degraded" : "other";
  return <span className={`sp-badge sp-${cls}`}>{status || "unknown"}</span>;
}

/**
 * Formats a maintenance window on an explicit UTC clock, e.g.
 * "2026-06-08 02:00 → 03:00 UTC" (second date shown when the window spans days).
 * Mirrors the published page (apps/statuspage view.tsx): the schedule must not
 * render in the viewer's local time, so the fixed UTC stamp keeps the preview
 * pixel-true to the SSR output regardless of the designer's machine timezone.
 */
function formatUtcWindow(startsAt: string, endsAt: string): string {
  const stamp = (iso: string) => iso.slice(0, 16).replace("T", " ");
  const sameDay = startsAt.slice(0, 10) === endsAt.slice(0, 10);
  const end = sameDay ? endsAt.slice(11, 16) : stamp(endsAt);
  return `${stamp(startsAt)} → ${end} UTC`;
}

/** Effective display name + description for a preview row. */
function previewMonitorName(m: PreviewMonitor): string {
  const override = m.displayName?.trim();
  return override ? override : m.name;
}

function previewMonitorDescription(m: PreviewMonitor): string | null {
  const description = m.description?.trim();
  return description ? description : null;
}

/**
 * Pixel-true replica of the published status page (apps/statuspage view.tsx),
 * driven by live designer state instead of the API. When `interactive`, rows
 * can be reordered by drag & drop and removed inline.
 */
export default function SpPreview({
  name,
  logoSrc,
  accentColor,
  backgroundColor,
  announcement,
  showUpcomingMaintenance,
  upcomingMaintenance,
  monitors,
  groups,
  device,
  interactive = false,
  onAdd,
  onNameChange,
  onPickLogo,
  onLogoRemove,
  onRemove,
  onReorder,
  onAssign,
  onAddGroup,
  onRenameGroup,
  onRemoveGroup,
  onReorderGroup,
  order,
  onPlaceTopLevel,
}: {
  name: string;
  logoSrc: string | null;
  accentColor: string;
  backgroundColor: string;
  /** Info banner text; empty/whitespace = hidden (mirrors the published page). */
  announcement?: string | null;
  /** Whether the public page lists upcoming maintenance windows. */
  showUpcomingMaintenance?: boolean;
  /** Real or sample upcoming windows (sampled when no API data yet). */
  upcomingMaintenance?: PreviewWindow[];
  monitors: PreviewMonitor[];
  /** Component groups in display order (enables grouped rendering). */
  groups?: PreviewGroup[];
  device: "desktop" | "mobile";
  interactive?: boolean;
  /** Opens the add-monitors dialog (rendered as a dashed card above the list). */
  onAdd?: () => void;
  /** Live page-name editing (inline title input in the header). */
  onNameChange?: (name: string) => void;
  /** Opens the logo file picker (only when the page exists). */
  onPickLogo?: () => void;
  onLogoRemove?: () => void;
  onRemove?: (id: string) => void;
  /** Move `dragId` to the position currently occupied by `overId`. */
  onReorder?: (dragId: string, overId: string) => void;
  /** Assign a monitor to a group (null = ungroup). */
  onAssign?: (monitorId: string, groupId: string | null) => void;
  /** Create a group inline in the preview; resolves false when it failed. */
  onAddGroup?: (name: string) => Promise<boolean> | void;
  /** Commit an inline group rename (blur / Enter). */
  onRenameGroup?: (id: string, name: string) => void;
  /** Delete a group (its monitors stay on the page, ungrouped). */
  onRemoveGroup?: (id: string) => void;
  /** Move `dragId` to the position currently occupied by `overId`. */
  onReorderGroup?: (dragId: string, overId: string) => void;
  /**
   * Shared top-level ordering: group ids and ungrouped monitor ids in the
   * order they render. Grouped monitors live inside their group instead.
   */
  order?: string[];
  /** Drop `dragId` at a top-level slot, before `beforeId` (null = the end). */
  onPlaceTopLevel?: (dragId: string, beforeId: string | null) => void;
}) {
  const pageStatus = deriveGroupStatus(monitors);
  const bannerText =
    pageStatus === "partial_outage" || pageStatus === "major_outage"
      ? "Some systems are experiencing issues"
      : pageStatus === "degraded"
        ? "Some systems are experiencing degraded performance"
        : pageStatus === "maintenance"
          ? "Maintenance in progress — checks are running but no incidents will be raised"
          : "All systems operational";
  const bannerClass =
    pageStatus === "partial_outage" || pageStatus === "major_outage"
      ? "sp-banner-down"
      : pageStatus === "degraded"
        ? "sp-banner-degraded"
        : pageStatus === "maintenance"
          ? "sp-banner-maintenance"
          : "sp-banner-ok";
  const rowDragId = useRef<string | null>(null);
  const groupDragId = useRef<string | null>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [dropGroupId, setDropGroupId] = useState<string | null>(null);
  const [draggingMonitor, setDraggingMonitor] = useState(false);
  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [draggingGroup, setDraggingGroup] = useState(false);
  const [dropSlotId, setDropSlotId] = useState<string | null>(null);
  const canManageGroups = Boolean(
    interactive && onAddGroup && onRenameGroup && onRemoveGroup,
  );

  // grouped layout: monitor members per group (page order), plus the shared
  // top-level ordering of groups and ungrouped monitors
  const groupIds = new Set((groups ?? []).map((g) => g.id));
  const groupById = new Map((groups ?? []).map((g) => [g.id, g]));
  const monitorsById = new Map(monitors.map((m) => [m.id, m]));
  const membersByGroup = new Map<string, PreviewMonitor[]>();
  for (const m of monitors) {
    if (m.groupId && groupIds.has(m.groupId)) {
      const list = membersByGroup.get(m.groupId) ?? [];
      list.push(m);
      membersByGroup.set(m.groupId, list);
    }
  }

  // groups and loose monitors share one top-level sequence; ids missing from
  // `order` (fresh state) are appended so nothing ever disappears
  const topLevel: string[] = [];
  const seenTop = new Set<string>();
  const pushTop = (itemId: string) => {
    if (seenTop.has(itemId)) return;
    seenTop.add(itemId);
    topLevel.push(itemId);
  };
  for (const itemId of order ?? []) {
    if (groupIds.has(itemId)) {
      pushTop(itemId);
      continue;
    }
    const m = monitorsById.get(itemId);
    if (m && !(m.groupId && groupIds.has(m.groupId))) pushTop(itemId);
  }
  for (const g of groups ?? []) pushTop(g.id);
  for (const m of monitors) {
    if (!(m.groupId && groupIds.has(m.groupId))) pushTop(m.id);
  }
  const showingSlots = interactive && (draggingMonitor || draggingGroup);

  /** Shared drag start for a monitor row (the row card or its gutter grip). */
  const beginRowDrag = (e: React.DragEvent, monitorId: string) => {
    rowDragId.current = monitorId;
    setDraggingMonitor(true);
    e.dataTransfer.effectAllowed = "move";
    // required for Firefox to initiate the drag
    e.dataTransfer.setData("text/plain", monitorId);
  };

  /** Shared drag start for a group (the header or its gutter grip). */
  const beginGroupDrag = (e: React.DragEvent, groupId: string) => {
    groupDragId.current = groupId;
    setDraggingGroup(true);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", groupId);
  };

  /** One monitor row — identical markup for grouped and ungrouped rows. */
  const renderRow = (m: PreviewMonitor) => {
    const checks = m.checks ?? synthesizedChecks(m.id, m.status);
    const displayName = previewMonitorName(m);
    const description = previewMonitorDescription(m);
    return (
      <li
        key={m.id}
        className={`sp-row ${interactive ? "sp-row-int" : ""}`}
        draggable={interactive}
        onDragStart={(e) => beginRowDrag(e, m.id)}
        onDragOver={(e) => {
          if (!interactive) return;
          if (rowDragId.current === null && groupDragId.current === null) return;
          if (rowDragId.current === m.id) return;
          e.preventDefault();
          // keep the hovered group from also receiving this drag
          e.stopPropagation();
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const monitorId = rowDragId.current;
          const movingGroupId = groupDragId.current;
          rowDragId.current = null;
          groupDragId.current = null;
          setDropGroupId(null);
          setDropSlotId(null);
          setDraggingMonitor(false);
          setDraggingGroup(false);
          if (movingGroupId) {
            if (movingGroupId !== m.groupId) onReorderGroup?.(movingGroupId, m.groupId ?? m.id);
            return;
          }
          if (!monitorId || monitorId === m.id) return;
          const dragged = monitors.find((x) => x.id === monitorId);
          // dropping on a row of another group moves the monitor into that group;
          // within the same group it reorders page positions
          if ((dragged?.groupId ?? null) !== (m.groupId ?? null)) {
            onAssign?.(monitorId, m.groupId ?? null);
          } else {
            onReorder?.(monitorId, m.id);
          }
        }}
        onDragEnd={() => {
          rowDragId.current = null;
          setDropGroupId(null);
          setDropSlotId(null);
          setDraggingMonitor(false);
        }}
      >
        {interactive ? (
          <span
            className="sp-grip"
            aria-hidden="true"
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              beginRowDrag(e, m.id);
            }}
          >
            <GripVertical size={13} />
          </span>
        ) : null}
        <div className="sp-row-top">
          <span className="sp-name">{displayName}</span>
          {statusBadge(m.status, m.isInMaintenance)}
          <span className="sp-uptime">
            {m.uptime ?? "no data yet"}
          </span>
        </div>
        {description ? <p className="sp-desc">{description}</p> : null}
        <div className="sp-bars">
          {checks.length === 0 ? (
            <div className="sp-bar sp-none" />
          ) : (
            checks.map((c, i) => (
              <div
                key={i}
                className={`sp-bar ${!c.ok ? "sp-fail" : c.slow ? "sp-degraded" : "sp-ok"}`}
              />
            ))
          )}
        </div>
        <div className="sp-muted sp-last" />
        {interactive && onRemove ? (
          <button
            type="button"
            className="sp-remove"
            aria-label={`Remove ${displayName}`}
            title="Remove from page"
            onClick={() => onRemove(m.id)}
          >
            <X size={12} />
          </button>
        ) : null}
      </li>
    );
  };

  /** One group section (header + member rows). */
  const renderGroup = (g: PreviewGroup) => {
    const members = membersByGroup.get(g.id) ?? [];
    const gStatus: GroupStatus = deriveGroupStatus(members);
    return (
      <li
        key={g.id}
        className={`sp-group${dropGroupId === g.id ? " sp-group-drop" : ""}`}
        onDragOver={(e) => {
          if (!interactive) return;
          if (rowDragId.current === null && groupDragId.current === null) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (dropGroupId !== g.id) setDropGroupId(g.id);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDropGroupId((cur) => (cur === g.id ? null : cur));
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const monitorId = rowDragId.current;
          const movingGroupId = groupDragId.current;
          rowDragId.current = null;
          groupDragId.current = null;
          setDropGroupId(null);
          setDraggingMonitor(false);
          setDraggingGroup(false);
          if (monitorId) {
            onAssign?.(monitorId, g.id);
          } else if (movingGroupId && movingGroupId !== g.id) {
            onReorderGroup?.(movingGroupId, g.id);
          }
        }}
      >
        <div
          className="sp-group-head"
          draggable={canManageGroups && Boolean(onReorderGroup)}
          onDragStart={(e) => {
            beginGroupDrag(e, g.id);
          }}
          onDragEnd={() => {
            groupDragId.current = null;
            setDraggingGroup(false);
            setDropGroupId(null);
            setDropSlotId(null);
          }}
        >
          {canManageGroups && onReorderGroup ? (
            <span
              className="sp-group-grip"
              title="Drag to reorder groups"
              draggable
              onDragStart={(e) => {
                e.stopPropagation();
                beginGroupDrag(e, g.id);
              }}
            >
              <GripVertical size={13} />
            </span>
          ) : null}
          {renamingGroupId === g.id && canManageGroups && onRenameGroup ? (
            <input
              key={`${g.id}-${g.name}`}
              defaultValue={g.name}
              autoFocus
              className="sp-group-input"
              aria-label={`Rename group ${g.name}`}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                const next = e.target.value.trim();
                setRenamingGroupId(null);
                if (next && next !== g.name) onRenameGroup(g.id, next);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  e.currentTarget.value = g.name;
                  e.currentTarget.blur();
                }
              }}
            />
          ) : (
            <span
              className="sp-group-name"
              title={canManageGroups && onRenameGroup ? "Double-click to rename" : undefined}
              onDoubleClick={
                canManageGroups && onRenameGroup
                  ? () => setRenamingGroupId(g.id)
                  : undefined
              }
            >
              {g.name}
            </span>
          )}
          <span
            className={`sp-badge ${groupStatusClass(gStatus)}`}
            data-status={gStatus}
          >
            {groupStatusLabel(gStatus)}
          </span>
          {canManageGroups && onRemoveGroup ? (
            <button
              type="button"
              className="sp-group-del"
              aria-label={`Delete group ${g.name}`}
              title="Delete group (monitors stay on the page)"
              onClick={() => onRemoveGroup(g.id)}
            >
              <Trash2 size={13} />
            </button>
          ) : null}
        </div>
        <ul className="sp-group-list">
          {members.map((m) => renderRow(m))}
        </ul>
        {members.length === 0 ? (
          <p className="sp-group-empty">
            {canManageGroups
              ? "Drag a monitor here to add it to this group."
              : "No monitors in this group yet."}
          </p>
        ) : null}
      </li>
    );
  };

  /** Insertion slot between two top-level items (shown while dragging). */
  const renderDropSlot = (beforeId: string | null) => {
    const slotId = beforeId ?? "__end";
    return (
      <li
        key={`slot-${slotId}`}
        className={`sp-slot${dropSlotId === slotId ? " sp-slot-active" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          if (dropSlotId !== slotId) setDropSlotId(slotId);
        }}
        onDragLeave={() => setDropSlotId((cur) => (cur === slotId ? null : cur))}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const dragId = rowDragId.current ?? groupDragId.current;
          rowDragId.current = null;
          groupDragId.current = null;
          setDropGroupId(null);
          setDropSlotId(null);
          setDraggingMonitor(false);
          setDraggingGroup(false);
          if (dragId) onPlaceTopLevel?.(dragId, beforeId);
        }}
      />
    );
  };

  const style = {
    ...(accentColor ? ({ "--sp-accent": accentColor } as CSSProperties) : {}),
    ...(backgroundColor ? ({ "--sp-bg": backgroundColor } as CSSProperties) : {}),
  };

  return (
    <div
      className="sp-embed mx-auto w-full transition-[max-width] duration-300"
      style={{ maxWidth: device === "mobile" ? 400 : 760, ...style }}
    >
      <main className="sp-container">
        <div className="sp-header">
          {interactive ? (
            <>
              <div className="sp-logo-zone">
                {logoSrc ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={logoSrc} alt={name} className="sp-logo" />
                    {onPickLogo ? (
                      <span className="sp-logo-tools">
                        <button
                          type="button"
                          className="sp-logo-tool"
                          title="Replace logo"
                          aria-label="Replace logo"
                          onClick={onPickLogo}
                        >
                          <Pencil size={13} />
                        </button>
                        {onLogoRemove ? (
                          <button
                            type="button"
                            className="sp-logo-tool sp-logo-tool-danger"
                            title="Remove logo"
                            aria-label="Remove logo"
                            onClick={onLogoRemove}
                          >
                            <Trash2 size={13} />
                          </button>
                        ) : null}
                      </span>
                    ) : null}
                  </>
                ) : onPickLogo ? (
                  <button type="button" className="sp-logo-add" onClick={onPickLogo}>
                    <ImagePlus size={15} />
                    Add logo
                  </button>
                ) : null}
              </div>
              <input
                className="sp-title-input"
                value={name}
                onChange={(e) => onNameChange?.(e.target.value)}
                placeholder="Untitled page"
                aria-label="Page name"
              />
            </>
          ) : (
            <>
              {logoSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={logoSrc} alt={name} className="sp-logo" />
              ) : null}
              <h1 className="sp-title">{name || "Untitled page"}</h1>
            </>
          )}
        </div>

        <div className={`sp-banner ${bannerClass}`}>{bannerText}</div>

        {/* announcement banner — plain text, mirrors the published page */}
        {announcement?.trim() ? (
          <div className="sp-banner sp-banner-info">{announcement}</div>
        ) : null}

        {interactive ? (
          <button type="button" className="sp-add" onClick={onAdd}>
            <Plus size={14} />
            Add monitors
          </button>
        ) : null}

        {monitors.length === 0 ? (
          <p className="sp-muted">
            {interactive
              ? "No monitors published yet — add one above."
              : "No monitors published on this page yet."}
          </p>
        ) : (
          <ul
            className="sp-list"
            // allow drops in the gaps between rows
            onDragOver={interactive ? (e) => e.preventDefault() : undefined}
            onDrop={
              interactive
                ? (e) => {
                    e.preventDefault();
                    const monitorId = rowDragId.current;
                    rowDragId.current = null;
                    setDropGroupId(null);
                    // dropped on empty page space → top level
                    if (monitorId) onAssign?.(monitorId, null);
                  }
                : undefined
            }
          >
            {topLevel.map((itemId) => {
              const itemGroup = groupById.get(itemId);
              const itemMonitor = monitorsById.get(itemId);
              return (
                <Fragment key={itemId}>
                  {showingSlots ? renderDropSlot(itemId) : null}
                  {itemGroup ? renderGroup(itemGroup) : itemMonitor ? renderRow(itemMonitor) : null}
                </Fragment>
              );
            })}
            {showingSlots ? renderDropSlot(null) : null}
          </ul>
        )}

        {canManageGroups ? (
          groupFormOpen ? (
            <form
              className="sp-group-add-form"
              onSubmit={(e) => {
                e.preventDefault();
                const groupName = newGroupName.trim();
                if (!groupName) return;
                void Promise.resolve(onAddGroup!(groupName)).then((created) => {
                  // the designer already showed an error toast
                  if (created === false) return;
                  setNewGroupName("");
                  setGroupFormOpen(false);
                });
              }}
            >
              <input
                autoFocus
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setGroupFormOpen(false);
                    setNewGroupName("");
                  }
                }}
                placeholder="Group name"
                aria-label="New group name"
                maxLength={60}
              />
              <button type="submit" className="sp-group-add-primary" disabled={!newGroupName.trim()}>
                Add group
              </button>
              <button
                type="button"
                onClick={() => {
                  setGroupFormOpen(false);
                  setNewGroupName("");
                }}
              >
                Cancel
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="sp-add sp-add-group"
              onClick={() => setGroupFormOpen(true)}
            >
              <Plus size={14} />
              Add group
            </button>
          )
        ) : null}

        {showUpcomingMaintenance && (upcomingMaintenance?.length ?? 0) > 0 ? (
          <section className="sp-upcoming">
            <h2 className="sp-section-title">Scheduled maintenance</h2>
            <ul className="sp-window-list">
              {upcomingMaintenance!.map((w) => (
                <li key={w.windowId} className="sp-window">
                  <div className="sp-row-top">
                    <span className="sp-name">{w.name}</span>
                    {w.recurrence === "weekly" ? (
                      <span className="sp-chip">weekly</span>
                    ) : null}
                  </div>
                  <div className="sp-muted sp-last">
                    {formatUtcWindow(w.startsAt, w.endsAt)}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
    </div>
  );
}
