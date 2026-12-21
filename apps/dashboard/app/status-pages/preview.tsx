"use client";

import { useRef, useState } from "react";
import { GripVertical, ImagePlus, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  StatusPageTheme,
  effectiveMonitorName,
  type StatusPageThemeId,
  type StatusPageThemeMode,
  type StatusPageThemeProps,
  type ThemeEditor,
  type ThemeEditorItemProps,
  type ThemeGroup,
  type ThemeGroupLayout,
  type ThemeIncidentPage,
  type ThemeMaintenanceNotice,
  type ThemeMonitor,
  type ThemeUpcomingWindow,
} from "@staysgreen/status-page-themes";
import "./sp-preview.css";

export type { PublicCheck, PublicGroup, PublicHistory, PublicMonitor, PublicPage } from "./editor-helpers";
export type PreviewWindow = ThemeUpcomingWindow;
export type PreviewMonitor = ThemeMonitor;
export type PreviewMaintenanceNotice = ThemeMaintenanceNotice;

export interface PreviewGroup {
  id: string;
  name: string;
}

const EMPTY_INCIDENTS: ThemeIncidentPage = { items: [], page: 1, pageSize: 10, hasMore: false };

/**
 * Live designer preview. Renders the exact shared StatusPageTheme component
 * used by the public status page, driven by the designer's current form
 * state, and injects inline editing (rename, drag/drop, add/remove) through
 * the theme's editor hooks so all five themes stay fully editable.
 */
export default function SpPreview({
  name,
  slug = "your-page",
  logoSrc,
  accentColor,
  backgroundColor,
  announcement,
  showUpcomingMaintenance = false,
  upcomingMaintenance,
  maintenanceNotices,
  monitors,
  groups,
  incidents = EMPTY_INCIDENTS,
  order,
  theme = "classic",
  mode = "light",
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
}: {
  name: string;
  slug?: string;
  logoSrc: string | null;
  accentColor: string;
  backgroundColor: string;
  /** Info banner text; empty/whitespace = hidden (mirrors the published page). */
  announcement?: string | null;
  showUpcomingMaintenance?: boolean;
  upcomingMaintenance?: ThemeUpcomingWindow[];
  maintenanceNotices?: ThemeMaintenanceNotice[] | null;
  monitors: ThemeMonitor[];
  groups?: PreviewGroup[];
  incidents?: ThemeIncidentPage;
  order?: string[];
  theme?: StatusPageThemeId | string;
  mode?: StatusPageThemeMode | string;
  device: "desktop" | "mobile";
  interactive?: boolean;
  onAdd?: () => void;
  onNameChange?: (name: string) => void;
  onPickLogo?: () => void;
  onLogoRemove?: () => void;
  onRemove?: (id: string) => void;
  onReorder?: (dragId: string, overId: string) => void;
  onAssign?: (monitorId: string, groupId: string | null) => void;
  onAddGroup?: (name: string) => Promise<boolean> | void;
  onRenameGroup?: (id: string, name: string) => void;
  onRemoveGroup?: (id: string) => void;
  onReorderGroup?: (dragId: string, overId: string) => void;
}) {
  const rowDragId = useRef<string | null>(null);
  const groupDragId = useRef<string | null>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [dropGroupId, setDropGroupId] = useState<string | null>(null);
  const [draggingMonitor, setDraggingMonitor] = useState(false);
  const [draggingGroup, setDraggingGroup] = useState(false);
  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const canManageGroups = Boolean(interactive && onAddGroup && onRenameGroup && onRemoveGroup);

  const themeGroups: ThemeGroup[] = (groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    monitorIds: monitors.filter((m) => m.groupId === g.id).map((m) => m.id),
  }));

  const beginRowDrag = (e: React.DragEvent, monitorId: string) => {
    rowDragId.current = monitorId;
    setDraggingMonitor(true);
    e.dataTransfer.effectAllowed = "move";
    // required for Firefox to initiate the drag
    e.dataTransfer.setData("text/plain", monitorId);
  };

  const beginGroupDrag = (e: React.DragEvent, groupId: string) => {
    groupDragId.current = groupId;
    setDraggingGroup(true);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", groupId);
  };

  const clearDrag = () => {
    rowDragId.current = null;
    groupDragId.current = null;
    setDropGroupId(null);
    setDraggingMonitor(false);
    setDraggingGroup(false);
  };

  const editor: ThemeEditor | undefined = interactive
    ? {
        renderLogo: (className) => (
          <div className="spt-editor-logo-zone">
            {logoSrc ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logoSrc} alt={name} className={className} />
                {onPickLogo ? (
                  <span className="spt-editor-logo-tools">
                    <button
                      type="button"
                      className="spt-editor-logo-tool"
                      title="Replace logo"
                      aria-label="Replace logo"
                      onClick={onPickLogo}
                    >
                      <Pencil size={13} />
                    </button>
                    {onLogoRemove ? (
                      <button
                        type="button"
                        className="spt-editor-logo-tool spt-editor-logo-tool-danger"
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
              <button type="button" className="spt-editor-logo-add" onClick={onPickLogo}>
                <ImagePlus size={15} />
                Add logo
              </button>
            ) : null}
          </div>
        ),
        renderTitle: (className) => (
          <input
            className={`${className} spt-editor-title-input`}
            value={name}
            onChange={(e) => onNameChange?.(e.target.value)}
            placeholder="Untitled page"
            aria-label="Page name"
          />
        ),
        monitorProps: (monitor): ThemeEditorItemProps => ({
          draggable: true,
          onDragStart: (e) => beginRowDrag(e, monitor.id),
          onDragOver: (e) => {
            if (rowDragId.current === null && groupDragId.current === null) return;
            if (rowDragId.current === monitor.id) return;
            e.preventDefault();
            e.stopPropagation();
          },
          onDrop: (e) => {
            e.preventDefault();
            e.stopPropagation();
            const monitorId = rowDragId.current;
            const movingGroupId = groupDragId.current;
            clearDrag();
            if (movingGroupId) {
              if (movingGroupId !== monitor.groupId) {
                onReorderGroup?.(movingGroupId, monitor.groupId ?? monitor.id);
              }
              return;
            }
            if (!monitorId || monitorId === monitor.id) return;
            const dragged = monitors.find((x) => x.id === monitorId);
            if ((dragged?.groupId ?? null) !== (monitor.groupId ?? null)) {
              onAssign?.(monitorId, monitor.groupId ?? null);
            } else {
              onReorder?.(monitorId, monitor.id);
            }
          },
          onDragEnd: clearDrag,
        }),
        renderMonitorBefore: (monitor) => (
          <span
            className="spt-editor-grip"
            aria-hidden="true"
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              beginRowDrag(e, monitor.id);
            }}
          >
            <GripVertical size={13} />
          </span>
        ),
        renderMonitorTools:
          interactive && onRemove
            ? (monitor) => (
                <button
                  type="button"
                  className="spt-editor-remove"
                  aria-label={`Remove ${effectiveMonitorName(monitor)}`}
                  title="Remove from page"
                  onClick={() => onRemove(monitor.id)}
                >
                  <X size={12} />
                </button>
              )
            : undefined,
        groupProps: (group): ThemeEditorItemProps => ({
          "data-spt-drop": dropGroupId === group.id ? "true" : undefined,
          onDragOver: (e) => {
            if (rowDragId.current === null && groupDragId.current === null) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            if (dropGroupId !== group.id) setDropGroupId(group.id);
          },
          onDragLeave: (e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropGroupId((cur) => (cur === group.id ? null : cur));
            }
          },
          onDrop: (e) => {
            e.preventDefault();
            e.stopPropagation();
            const monitorId = rowDragId.current;
            const movingGroupId = groupDragId.current;
            clearDrag();
            if (monitorId) {
              onAssign?.(monitorId, group.id);
            } else if (movingGroupId && movingGroupId !== group.id) {
              onReorderGroup?.(movingGroupId, group.id);
            }
          },
        }),
        groupHeaderProps: (group): ThemeEditorItemProps => ({
          draggable: canManageGroups && Boolean(onReorderGroup),
          onDragStart: (e) => beginGroupDrag(e, group.id),
          onDragEnd: clearDrag,
        }),
        renderGroupTitle: (group, className) =>
          renamingGroupId === group.id && canManageGroups && onRenameGroup ? (
            <input
              key={`${group.id}-${group.name}`}
              defaultValue={group.name}
              autoFocus
              className={`${className} spt-editor-group-input`}
              aria-label={`Rename group ${group.name}`}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                const next = e.target.value.trim();
                setRenamingGroupId(null);
                if (next && next !== group.name) onRenameGroup(group.id, next);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  e.currentTarget.value = group.name;
                  e.currentTarget.blur();
                }
              }}
            />
          ) : (
            <span
              className={`${className} spt-editor-group-title`}
              title={
                canManageGroups && onRenameGroup
                  ? "Double-click or press Enter to rename"
                  : undefined
              }
              role={canManageGroups && onRenameGroup ? "button" : undefined}
              tabIndex={canManageGroups && onRenameGroup ? 0 : undefined}
              onDoubleClick={
                canManageGroups && onRenameGroup
                  ? () => setRenamingGroupId(group.id)
                  : undefined
              }
              onKeyDown={
                canManageGroups && onRenameGroup
                  ? (e) => {
                      if (e.key === "Enter" || e.key === "F2") {
                        e.preventDefault();
                        setRenamingGroupId(group.id);
                      }
                    }
                  : undefined
              }
            >
              {group.name}
            </span>
          ),
        renderGroupTools: (group) => (
          <>
            {canManageGroups && onReorderGroup ? (
              <span
                className="spt-editor-group-grip"
                title="Drag to reorder groups"
                aria-hidden="true"
                draggable
                onDragStart={(e) => {
                  e.stopPropagation();
                  beginGroupDrag(e, group.id);
                }}
              >
                <GripVertical size={13} />
              </span>
            ) : null}
            {canManageGroups && onRemoveGroup ? (
              <button
                type="button"
                className="spt-editor-group-del"
                aria-label={`Delete group ${group.name}`}
                title="Delete group (monitors stay on the page)"
                onClick={() => onRemoveGroup(group.id)}
              >
                <Trash2 size={13} />
              </button>
            ) : null}
          </>
        ),
        renderGroupEmpty: (group: ThemeGroupLayout) =>
          canManageGroups ? (
            <p className="spt-editor-group-empty">Drag a monitor here to add it to this group.</p>
          ) : undefined,
        renderBeforeList:
          interactive && onAdd
            ? () => (
                <button type="button" className="spt-editor-add" onClick={onAdd}>
                  <Plus size={14} />
                  Add monitors
                </button>
              )
            : undefined,
        renderAfterList: canManageGroups
          ? () =>
              groupFormOpen ? (
                <form
                  className="spt-editor-group-add-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const groupName = newGroupName.trim();
                    if (!groupName) return;
                    void Promise.resolve(onAddGroup!(groupName)).then((created) => {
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
                  <button
                    type="submit"
                    className="spt-editor-group-add-primary"
                    disabled={!newGroupName.trim()}
                  >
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
                  className="spt-editor-add spt-editor-add-group"
                  onClick={() => setGroupFormOpen(true)}
                >
                  <Plus size={14} />
                  Add group
                </button>
              )
          : undefined,
      }
    : undefined;

  const themeProps: StatusPageThemeProps = {
    slug: slug || "your-page",
    name,
    logoUrl: logoSrc,
    accentColor: accentColor || null,
    backgroundColor: backgroundColor || null,
    announcement,
    theme,
    mode,
    monitors,
    groups: themeGroups,
    order,
    showUpcomingMaintenance,
    upcomingMaintenance: showUpcomingMaintenance ? (upcomingMaintenance ?? []) : [],
    maintenanceNotices: maintenanceNotices ?? [],
    incidents,
    feedUrl: `/${slug || "your-page"}/feed.xml`,
    atomUrl: `/${slug || "your-page"}/atom.xml`,
    badgeUrl: `/${slug || "your-page"}/badge.svg`,
    preview: true,
    editor,
  };

  return (
    <div
      className={`sp-embed spt-embed mx-auto w-full transition-[max-width] duration-300${
        draggingMonitor || draggingGroup ? " is-dragging" : ""
      }`}
      style={{ maxWidth: device === "mobile" ? 400 : 760 }}
      onDragOver={
        interactive
          ? (e) => {
              if (rowDragId.current === null && groupDragId.current === null) return;
              e.preventDefault();
            }
          : undefined
      }
      onDrop={
        interactive
          ? (e) => {
              e.preventDefault();
              const monitorId = rowDragId.current;
              clearDrag();
              // dropped on empty page space → top level
              if (monitorId) onAssign?.(monitorId, null);
            }
          : undefined
      }
    >
      <StatusPageTheme {...themeProps} />
    </div>
  );
}
