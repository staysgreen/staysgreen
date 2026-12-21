"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ExternalLink,
  Monitor as MonitorIcon,
  Moon,
  RotateCcw,
  Rss,
  Smartphone,
  Sun,
} from "lucide-react";
import { toast } from "sonner";
import type { Monitor, StatusPage, StatusPageDomain, StatusPageGroup } from "@/lib/api";
import {
  DEFAULT_STATUS_PAGE_THEME_MODE,
  normalizeStatusPageTheme,
  normalizeStatusPageThemeMode,
  type StatusPageThemeId,
  type StatusPageThemeMode,
  type ThemeMonitor,
} from "@staysgreen/status-page-themes";
import type {
  PublicHistory,
  PublicPage,
  PreviewWindow,
} from "./editor-helpers";
import {
  buildCreateBrandingPatch,
  buildCreatePayload,
  buildInitialOrder,
  buildPreviewIncidents,
  buildPreviewMaintenanceNotices,
  buildPreviewMonitors,
  buildUpdatePayload,
  moveTo,
  resolvePreviewMode,
} from "./editor-helpers";
import SpPreview from "./preview";
import { ThemePicker } from "./theme-picker";
import { CreateDomain, DomainList } from "./domain-list";
import {
  MAX_DESCRIPTION,
  MAX_DISPLAY_NAME,
  emptyOverrideDraft,
  hasOverride,
  normalizeOverrideDraft,
  toOverrideDraft,
  validateOverrideDraft,
  type MonitorOverrideDraft,
  type ValidationErrors,
} from "./helpers";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Separator,
  MicroLabel,
  cn,
} from "@staysgreen/ui";
import { copyText } from "@/lib/clipboard";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const HEX = /^#[0-9a-fA-F]{6}$/;
const MAX_ANNOUNCEMENT = 500;

/** Sample windows shown in the preview before real data exists (create mode
 * or a page without upcoming maintenance yet). */
const SAMPLE_UPCOMING: PreviewWindow[] = [
  {
    windowId: "sample-weekly",
    name: "Weekly database maintenance",
    startsAt: "2026-12-10T02:00:00.000Z",
    endsAt: "2026-12-10T03:00:00.000Z",
    recurrence: "weekly",
  },
  {
    windowId: "sample-once",
    name: "Cloud provider network upgrade",
    startsAt: "2026-12-14T22:00:00.000Z",
    endsAt: "2026-12-15T00:00:00.000Z",
    recurrence: "none",
  },
];

export interface DesignerProps {
  mode: "create" | "edit";
  monitors: Monitor[];
  publicUrlBase: string;
  page?: StatusPage;
  /** Real check/uptime data from the public endpoint (edit mode, may be null). */
  publicPage?: PublicPage | null;
  /** Real 90-day history + incident page for the preview (edit mode, may be null). */
  publicHistory?: PublicHistory | null;
}

/**
 * Full-screen status page designer: controls on the left, live
 * pixel-true preview on the right. Create mode POSTs a new page and
 * navigates here; edit mode PATCHes in place.
 */
export default function StatusPageDesigner({
  mode,
  monitors,
  publicUrlBase,
  page,
  publicPage,
  publicHistory,
}: DesignerProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ---- form state ----
  const [name, setName] = useState(page?.name ?? "");
  const [slug, setSlug] = useState("");
  // ordered selection: index = position on the public page
  const [selected, setSelected] = useState<string[]>(() => page?.monitorIds ?? []);
  const [accentColor, setAccentColor] = useState(page?.accentColor ?? "");
  const [backgroundColor, setBackgroundColor] = useState(
    page?.backgroundColor ?? "",
  );
  const [logoUrl, setLogoUrl] = useState(page?.logoUrl ?? null);
  const [announcement, setAnnouncement] = useState(page?.announcement ?? "");
  const [showUpcomingMaintenance, setShowUpcomingMaintenance] = useState(
    page?.showUpcomingMaintenance ?? false,
  );
  const [autoAnnounceMaintenance, setAutoAnnounceMaintenance] = useState(
    page?.autoAnnounceMaintenance ?? true,
  );
  // monitorId → editable public display name / description override
  const [overrides, setOverrides] = useState<Record<string, MonitorOverrideDraft>>(() =>
    buildInitialOverrideDrafts(page, publicPage),
  );
  const [theme, setTheme] = useState<StatusPageThemeId>(() =>
    normalizeStatusPageTheme(page?.theme),
  );
  const [themeMode, setThemeMode] = useState<StatusPageThemeMode>(() =>
    normalizeStatusPageThemeMode(page?.themeMode),
  );
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // ---- component groups (edit mode: created/renamed/deleted immediately) ----
  const [groups, setGroups] = useState<StatusPageGroup[]>(() => page?.groups ?? []);
  // monitorId → groupId | null; assignment saved with the page PATCH
  const [assignments, setAssignments] = useState<Record<string, string | null>>(() =>
    Object.fromEntries((publicPage?.monitors ?? []).map((m) => [m.id, m.groupId ?? null])),
  );
  // shared top-level order: group ids + ungrouped monitor ids, as rendered
  const [order, setOrder] = useState<string[]>(() =>
    buildInitialOrder(page?.monitorIds ?? [], assignments, page?.groups ?? [], publicPage ?? null),
  );

  // ---- add-monitors dialog ----
  const [addOpen, setAddOpen] = useState(false);
  const [query, setQuery] = useState("");

  // ---- preview chrome ----
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [previewMode, setPreviewMode] = useState<"light" | "dark">(() =>
    resolvePreviewMode(page?.themeMode ?? DEFAULT_STATUS_PAGE_THEME_MODE),
  );
  useEffect(() => {
    if (themeMode !== "system") setPreviewMode(themeMode);
  }, [themeMode]);

  // ---- domains (edit mode only; designer owns the fetch) ----
  const [domains, setDomains] = useState<StatusPageDomain[] | null>(null);
  const refetchDomains = useCallback(async () => {
    if (!page) return;
    const res = await fetch(`/api/status-pages/${page.id}/domains`);
    setDomains(res.ok ? ((await res.json()) as StatusPageDomain[]) : []);
  }, [page]);
  useEffect(() => {
    void refetchDomains();
  }, [refetchDomains]);

  // ---- dirty detection ----
  const initial = useRef({
    name: page?.name ?? "",
    accent: page?.accentColor ?? "",
    bg: page?.backgroundColor ?? "",
    selected: page?.monitorIds ?? [],
    announcement: page?.announcement ?? "",
    showUpcomingMaintenance: page?.showUpcomingMaintenance ?? false,
    autoAnnounceMaintenance: page?.autoAnnounceMaintenance ?? true,
    overrides: buildInitialOverrideDrafts(page, publicPage),
    theme: normalizeStatusPageTheme(page?.theme),
    themeMode: normalizeStatusPageThemeMode(page?.themeMode),
    assignments: Object.fromEntries(
      (publicPage?.monitors ?? []).map((m) => [m.id, m.groupId ?? null]),
    ) as Record<string, string | null>,
    order: order,
  });
  const assignmentsChanged =
    selected.some((id) => (assignments[id] ?? null) !== (initial.current.assignments[id] ?? null)) ||
    Object.keys(initial.current.assignments).some(
      (id) => selected.includes(id) && (assignments[id] ?? null) !== (initial.current.assignments[id] ?? null),
    );
  const orderChanged =
    order.length !== initial.current.order.length ||
    order.some((id, i) => id !== initial.current.order[i]);
  const overridesChanged = [...new Set([...selected, ...Object.keys(initial.current.overrides)])].some(
    (id) => {
      if (!selected.includes(id)) return false;
      const current = normalizeOverrideDraft(overrides[id] ?? emptyOverrideDraft());
      const saved = normalizeOverrideDraft(initial.current.overrides[id] ?? emptyOverrideDraft());
      return current.displayName !== saved.displayName || current.description !== saved.description;
    },
  );
  const overrideErrors = useMemo(() => {
    const errors: Record<string, ValidationErrors> = {};
    for (const id of selected) {
      const errs = validateOverrideDraft(overrides[id] ?? emptyOverrideDraft());
      if (Object.keys(errs).length > 0) errors[id] = errs;
    }
    return errors;
  }, [selected, overrides]);
  const hasOverrideErrors = Object.keys(overrideErrors).length > 0;
  const dirty =
    name !== initial.current.name ||
    accentColor !== initial.current.accent ||
    backgroundColor !== initial.current.bg ||
    announcement !== initial.current.announcement ||
    showUpcomingMaintenance !== initial.current.showUpcomingMaintenance ||
    autoAnnounceMaintenance !== initial.current.autoAnnounceMaintenance ||
    overridesChanged ||
    theme !== initial.current.theme ||
    themeMode !== initial.current.themeMode ||
    assignmentsChanged ||
    orderChanged ||
    selected.length !== initial.current.selected.length ||
    selected.some((id, i) => id !== initial.current.selected[i]);

  // ---- preview data ----
  const monitorsById = useMemo(
    () => new Map(monitors.map((m) => [m.id, m])),
    [monitors],
  );
  const publicById = useMemo(
    () => new Map((publicPage?.monitors ?? []).map((m) => [m.id, m])),
    [publicPage],
  );
  const previewMonitors: ThemeMonitor[] = useMemo(
    () =>
      buildPreviewMonitors({
        selected,
        monitors,
        assignments,
        publicPage,
        publicHistory,
        overrides,
      }),
    [selected, monitors, assignments, publicPage, publicHistory, overrides],
  );
  const previewIncidents = useMemo(
    () => buildPreviewIncidents(publicHistory),
    [publicHistory],
  );
  const previewMaintenanceNotices = useMemo(
    () => buildPreviewMaintenanceNotices(publicHistory),
    [publicHistory],
  );

  // upcoming windows for the preview: real data when the API has any,
  // otherwise the fixed sample set (keeps the section visible while editing)
  const previewUpcoming: PreviewWindow[] = useMemo(() => {
    if (!showUpcomingMaintenance) return [];
    const real = publicPage?.upcomingMaintenance ?? [];
    return real.length > 0 ? real : SAMPLE_UPCOMING;
  }, [showUpcomingMaintenance, publicPage]);

  // reorder: move dragId to the position currently occupied by overId
  function reorder(dragId: string, overId: string) {
    setSelected((prev) => {
      const from = prev.indexOf(dragId);
      const to = prev.indexOf(overId);
      if (from === -1 || to === -1 || from === to) return prev;
      const next = [...prev];
      next.splice(from, 1);
      next.splice(to, 0, dragId);
      return next;
    });
    // ungrouped rows also reorder the shared top-level sequence
    if (!assignments[dragId] && !assignments[overId]) setOrder((prev) => moveTo(prev, dragId, overId));
  }

  // toggle in the add-monitors dialog: append to the end / remove
  function toggle(id: string) {
    const adding = !selected.includes(id);
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
    setOrder((prev) => {
      if (!adding) return prev.filter((x) => x !== id);
      return prev.includes(id) ? prev : [...prev, id];
    });
    if (!adding) {
      setAssignments((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  }

  function setMonitorOverride(id: string, patch: Partial<MonitorOverrideDraft>) {
    setOverrides((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? emptyOverrideDraft()), ...patch },
    }));
  }

  function resetMonitorOverride(id: string) {
    setOverrides((prev) => ({ ...prev, [id]: emptyOverrideDraft() }));
  }

  /** API payload for the current selection: always sends every selected monitor (null clears). */
  function overridePayload() {
    return selected.map((monitorId) => ({
      monitorId,
      ...normalizeOverrideDraft(overrides[monitorId] ?? emptyOverrideDraft()),
    }));
  }

  /** Snapshot for dirty detection after a successful save. */
  function snapshotOverrides() {
    return Object.fromEntries(
      selected.map((id) => [id, toOverrideDraft(normalizeOverrideDraft(overrides[id] ?? emptyOverrideDraft()))]),
    );
  }

  // ---- component groups (edit mode) ----

  /** Append a group from the preview's inline form; false = failed (toast shown). */
  async function addGroup(rawName: string): Promise<boolean> {
    const groupName = rawName.trim();
    if (!page || !groupName) return false;
    const res = await fetch(`/api/status-pages/${page.id}/groups`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: groupName }),
    });
    if (!res.ok) {
      toast.error(groupErrorMessage(((await res.json().catch(() => ({}))) as { error?: string }).error));
      return false;
    }
    const group = (await res.json()) as StatusPageGroup;
    setGroups((prev) => [...prev, group]);
    setOrder((prev) => (prev.includes(group.id) ? prev : [...prev, group.id]));
    return true;
  }

  async function renameGroup(groupId: string, name: string) {
    if (!page || !name.trim()) return;
    const res = await fetch(`/api/status-pages/${page.id}/groups/${groupId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: name.trim() }),
    });
    if (!res.ok) {
      toast.error(groupErrorMessage(((await res.json().catch(() => ({}))) as { error?: string }).error));
      return;
    }
    const updated = (await res.json()) as StatusPageGroup;
    setGroups((prev) => prev.map((g) => (g.id === groupId ? updated : g)));
  }

  /** Deletes the group; member monitors detach (server FK) and render ungrouped. */
  async function removeGroup(groupId: string) {
    if (!page) return;
    const res = await fetch(`/api/status-pages/${page.id}/groups/${groupId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      toast.error(groupErrorMessage(((await res.json().catch(() => ({}))) as { error?: string }).error));
      return;
    }
    setGroups((prev) => prev.filter((g) => g.id !== groupId));
    setAssignments((prev) => {
      const next: Record<string, string | null> = { ...prev };
      for (const [monitorId, gid] of Object.entries(prev)) {
        if (gid === groupId) next[monitorId] = null;
      }
      return next;
    });
    // members become loose: they inherit the group's slot in the top-level order
    setOrder((prev) =>
      prev.flatMap((itemId) =>
        itemId === groupId ? selected.filter((mid) => assignments[mid] === groupId) : itemId,
      ),
    );
  }

  /** Drag reorder of the preview group headers (shared top-level order). */
  function reorderGroups(dragGroupId: string, overGroupId: string) {
    if (dragGroupId === overGroupId) return;
    setOrder((prev) => moveTo(prev, dragGroupId, overGroupId));
  }

  /** Per-row group assignment from the preview (select or drag & drop). */
  function setMonitorGroup(monitorId: string, groupId: string | null) {
    const previous = assignments[monitorId] ?? null;
    setAssignments((prev) => ({ ...prev, [monitorId]: groupId }));
    if (groupId) {
      // grouped monitors live inside their group, not in the top-level order
      setOrder((prev) => prev.filter((x) => x !== monitorId));
      return;
    }
    if (previous) {
      // ungrouped: land right after the group it came from
      setOrder((prev) => {
        if (prev.includes(monitorId)) return prev;
        const at = prev.indexOf(previous);
        const next = [...prev];
        next.splice(at === -1 ? next.length : at + 1, 0, monitorId);
        return next;
      });
    }
  }

  const logoSrc = logoUrl
    ? logoUrl.startsWith("/")
      ? `/api/status-pages/${page?.id}/logo`
      : logoUrl
    : null;

  const previewUrl = `${publicUrlBase || "https://status.example.com"}/${
    mode === "edit" ? page?.slug : slug || "your-page"
  }`;

  // ---- actions ----
  const draftState = () => ({
    name,
    slug,
    monitorIds: selected,
    accentColor,
    backgroundColor,
    announcement,
    showUpcomingMaintenance,
    autoAnnounceMaintenance,
    theme,
    themeMode,
    monitorOverrides: overridePayload(),
    groups,
    assignments,
    order,
  });

  async function save() {
    if (hasOverrideErrors) {
      toast.error("Fix the highlighted monitor override fields before saving.");
      return;
    }
    setBusy(true);
    setSaveError(null);
    try {
      const overrideList = overridePayload();
      if (mode === "create") {
        const res = await fetch("/api/status-pages", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(buildCreatePayload(draftState())),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          const message = saveErrorMessage(body.error);
          setSaveError(message);
          toast.error(message);
          return;
        }
        const created = (await res.json()) as StatusPage;
        // Branding, announcement, auto-maintenance and overrides are PATCH-only
        // on the API — apply right after create when anything is set
        // (theme/themeMode ride POST).
        const hasOverrides = overrideList.some((o) => o.displayName || o.description);
        if (
          accentColor ||
          backgroundColor ||
          announcement.trim() ||
          showUpcomingMaintenance ||
          !autoAnnounceMaintenance ||
          hasOverrides
        ) {
          await fetch(`/api/status-pages/${created.id}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(buildCreateBrandingPatch(draftState())),
          });
        }
        router.push(`/status-pages/${created.id}`);
        router.refresh();
        return;
      }

      // edit mode — slug is immutable (API has no slug update), PATCH the rest
      const res = await fetch(`/api/status-pages/${page!.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildUpdatePayload(draftState())),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        const message = saveErrorMessage(body.error);
        setSaveError(message);
        toast.error(message);
        return;
      }
      const updated = (await res.json()) as StatusPage;
      initial.current = {
        name: updated.name,
        accent: updated.accentColor ?? "",
        bg: updated.backgroundColor ?? "",
        selected: updated.monitorIds,
        announcement: updated.announcement ?? "",
        showUpcomingMaintenance: updated.showUpcomingMaintenance ?? false,
        autoAnnounceMaintenance: updated.autoAnnounceMaintenance ?? true,
        overrides: snapshotOverrides(),
        theme: normalizeStatusPageTheme(updated.theme),
        themeMode: normalizeStatusPageThemeMode(updated.themeMode),
        assignments: Object.fromEntries(
          selected.map((monitorId) => [monitorId, assignments[monitorId] ?? null]),
        ) as Record<string, string | null>,
        order,
      };
      setSavedAt(Date.now());
      setTimeout(() => setSavedAt(null), 2000);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function uploadLogo(file: File) {
    setBusy(true);
    if (file.size > MAX_LOGO_BYTES) {
      toast.error("Logo must be smaller than 2MB.");
      setBusy(false);
      return;
    }
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/status-pages/${page!.id}/logo`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(
        body.error === "storage_not_configured"
          ? "File upload (R2) is not configured on this server."
          : body.error === "unsupported_file_type"
            ? "Unsupported file type (png/jpg/webp/svg)."
            : body.error === "file_too_large"
              ? "Logo must be smaller than 2MB."
              : "Logo upload failed.",
      );
      setBusy(false);
      return;
    }
    const data = (await res.json()) as { logoUrl?: string };
    setLogoUrl(data.logoUrl ?? null);
    setBusy(false);
    toast.success("Logo updated.");
    router.refresh();
  }

  async function removeLogo() {
    setBusy(true);
    const res = await fetch(`/api/status-pages/${page!.id}/logo`, {
      method: "DELETE",
    });
    if (!res.ok) {
      toast.error("Could not remove the logo. Please try again.");
      setBusy(false);
      return;
    }
    setLogoUrl(null);
    setBusy(false);
    toast.success("Logo removed.");
    router.refresh();
  }

  // ---- left panel sections ----
  const generalSection = (
    <section>
      <MicroLabel className="block">General</MicroLabel>
      <div className="mt-3 space-y-4">
        {mode === "create" ? (
          <div>
            <Label htmlFor="sp-slug" className="text-[13px]">
              Slug <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="sp-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="my-services"
              className="mt-1.5 font-mono text-[13px]"
              aria-describedby="sp-slug-hint"
            />
            <p id="sp-slug-hint" className="mt-1.5 break-all font-mono text-[11.5px] text-muted-foreground">
              Public URL: {previewUrl}
            </p>
          </div>
        ) : (
          <div>
            <Label className="text-[13px]">Public URL</Label>
            <a
              href={previewUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-1.5 flex items-center gap-1.5 break-all font-mono text-[12.5px] text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground"
            >
              {previewUrl}
              <ExternalLink className="size-3 shrink-0" />
            </a>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              Slug is permanent after creation.
            </p>
          </div>
        )}
      </div>
    </section>
  );

  const addMonitorsDialog = (
    <Dialog open={addOpen} onOpenChange={setAddOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add monitors</DialogTitle>
          <DialogDescription>
            Choose which monitors publish on this page. Changes show in the
            preview immediately.
          </DialogDescription>
        </DialogHeader>
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search monitors…"
          aria-label="Search monitors"
        />
        <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
          {(() => {
            const filtered = monitors.filter((m) =>
              m.name.toLowerCase().includes(query.trim().toLowerCase()),
            );
            if (filtered.length === 0) {
              return (
                <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">
                  No monitors match.
                </p>
              );
            }
            return filtered.map((m, i) => (
              <label
                key={m.id}
                className={cn(
                  "flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted",
                  i > 0 && "border-t border-border",
                )}
              >
                <Checkbox
                  checked={selected.includes(m.id)}
                  onCheckedChange={() => toggle(m.id)}
                />
                <span className="truncate text-[13px]">{m.name}</span>
                <span className="ml-auto shrink-0 font-mono text-[12px] text-muted-foreground">
                  {m.status}
                </span>
              </label>
            ));
          })()}
        </div>
        <DialogFooter>
          <span className="mr-auto self-center text-[12px] text-muted-foreground">
            {selected.length} selected
          </span>
          <Button size="sm" onClick={() => setAddOpen(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  // ---- groups live in the preview (add / rename / delete / drag-reorder) ----


  const themeSection = (
    <section>
      <MicroLabel className="block">Theme</MicroLabel>
      <p className="mt-2 text-[12.5px] text-muted-foreground">
        Choose a layout and visual identity for the public page. The preview
        updates instantly.
      </p>
      <div className="mt-3">
        <ThemePicker
          value={theme}
          previewMode={previewMode}
          onChange={setTheme}
          disabled={busy}
        />
      </div>
      <div className="mt-4">
        <Label className="text-[13px]">Default appearance</Label>
        <div
          className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg border border-border p-0.5"
          role="group"
          aria-label="Default appearance"
        >
          {(["system", "light", "dark"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={themeMode === option}
              disabled={busy}
              onClick={() => setThemeMode(option)}
              className={cn(
                "rounded-md px-2 py-1 text-[12px] capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60",
                themeMode === option
                  ? "bg-secondary font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {option === "system" ? "Auto" : option}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[11.5px] text-muted-foreground">
          Auto follows the visitor&apos;s system light/dark preference.
        </p>
      </div>
    </section>
  );

  const brandingSection = (
    <section>
      <MicroLabel className="block">Colors</MicroLabel>
      <p className="mt-2 text-[12.5px] text-muted-foreground">
        Logo, name and monitors are edited directly in the preview.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          Accent
          <input
            type="color"
            aria-label="Accent color"
            value={HEX.test(accentColor) ? accentColor : "#1db584"}
            onChange={(e) => setAccentColor(e.target.value)}
            className="h-7 w-10 cursor-pointer rounded border border-border bg-transparent p-0"
          />
        </label>
        <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          Background
          <input
            type="color"
            aria-label="Background color"
            value={HEX.test(backgroundColor) ? backgroundColor : "#ffffff"}
            onChange={(e) => setBackgroundColor(e.target.value)}
            className="h-7 w-10 cursor-pointer rounded border border-border bg-transparent p-0"
          />
        </label>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => {
            setAccentColor("");
            setBackgroundColor("");
          }}
          disabled={busy}
        >
          Reset to defaults
        </Button>
      </div>
    </section>
  );

  const announcementSection = (
    <section>
      <MicroLabel className="block">Announcement</MicroLabel>
      <div className="mt-3 space-y-4">
        <div>
          <Label htmlFor="sp-announcement" className="text-[13px]">
            Banner text <span className="text-muted-foreground">(optional)</span>
          </Label>
          <textarea
            id="sp-announcement"
            value={announcement}
            maxLength={MAX_ANNOUNCEMENT}
            rows={3}
            onChange={(e) => setAnnouncement(e.target.value)}
            placeholder="e.g. Scheduled network maintenance this weekend."
            aria-describedby="sp-announcement-hint"
            className="mt-1.5 w-full rounded-md border border-input bg-transparent px-3 py-2 text-[13px] shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:opacity-50"
          />
          <p id="sp-announcement-hint" className="mt-1.5 text-[11.5px] text-muted-foreground">
            Shown as an info banner on the public page. Plain text only.{" "}
            <span className="font-mono">
              {announcement.length}/{MAX_ANNOUNCEMENT}
            </span>
          </p>
        </div>
        <label className="flex items-start gap-2.5 text-[13px]">
          <Checkbox
            checked={showUpcomingMaintenance}
            onCheckedChange={(v) => setShowUpcomingMaintenance(v === true)}
            className="mt-0.5"
          />
          <span>
            Show upcoming maintenance
            <span className="mt-0.5 block text-[11.5px] font-normal text-muted-foreground">
              Lists scheduled maintenance windows on the public page.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2.5 text-[13px]">
          <Checkbox
            checked={autoAnnounceMaintenance}
            onCheckedChange={(v) => setAutoAnnounceMaintenance(v === true)}
            className="mt-0.5"
          />
          <span>
            Announce maintenance automatically
            <span className="mt-0.5 block text-[11.5px] font-normal text-muted-foreground">
              Publishes start and completed notices on the public timeline and RSS
              feed, and e-mails confirmed subscribers once per maintenance occurrence.
            </span>
          </span>
        </label>
      </div>
    </section>
  );

  const overridesSection = (
    <section>
      <MicroLabel className="block">Monitor overrides</MicroLabel>
      <p className="mt-2 text-[12.5px] text-muted-foreground">
        Customize how each component appears on the public page. Leave a field empty to use
        the monitor&apos;s own name and no description.
      </p>
      {selected.length === 0 ? (
        <p
          className="mt-3 rounded-lg border border-dashed border-border px-3 py-4 text-center text-[12.5px] text-muted-foreground"
          data-testid="monitor-overrides-empty"
        >
          No monitors attached yet. Add monitors to set a public display name or description.
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          {selected.map((id) => {
            const monitor = monitorsById.get(id);
            if (!monitor) return null;
            const draft = overrides[id] ?? emptyOverrideDraft();
            const errors = overrideErrors[id] ?? {};
            const custom = hasOverride(draft);
            return (
              <div
                key={id}
                className="rounded-lg border border-border px-3 py-3"
                data-testid={`monitor-override-${id}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium">{monitor.name}</p>
                    <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                      {custom ? "Custom public appearance" : "Using monitor defaults"}
                    </p>
                  </div>
                  {custom ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => resetMonitorOverride(id)}
                      disabled={busy}
                      aria-label={`Reset overrides for ${monitor.name}`}
                    >
                      <RotateCcw className="size-3" />
                      Reset
                    </Button>
                  ) : null}
                </div>
                <div className="mt-3 space-y-2.5">
                  <div>
                    <Label htmlFor={`sp-override-name-${id}`} className="text-[12.5px]">
                      Display name <span className="text-muted-foreground">(optional)</span>
                    </Label>
                    <Input
                      id={`sp-override-name-${id}`}
                      value={draft.displayName}
                      onChange={(e) => setMonitorOverride(id, { displayName: e.target.value })}
                      placeholder={monitor.name}
                      aria-invalid={Boolean(errors.displayName)}
                      aria-describedby={errors.displayName ? `sp-override-name-err-${id}` : undefined}
                      className="mt-1.5 text-[13px]"
                    />
                    {errors.displayName ? (
                      <p
                        id={`sp-override-name-err-${id}`}
                        className="mt-1 text-[11.5px] text-destructive"
                        role="alert"
                      >
                        {errors.displayName}
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Shown instead of &ldquo;{monitor.name}&rdquo;.{" "}
                        <span className="font-mono">
                          {draft.displayName.trim().length}/{MAX_DISPLAY_NAME}
                        </span>
                      </p>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={`sp-override-desc-${id}`} className="text-[12.5px]">
                      Description <span className="text-muted-foreground">(optional)</span>
                    </Label>
                    <textarea
                      id={`sp-override-desc-${id}`}
                      value={draft.description}
                      onChange={(e) => setMonitorOverride(id, { description: e.target.value })}
                      rows={2}
                      placeholder="e.g. Public website and checkout"
                      aria-invalid={Boolean(errors.description)}
                      aria-describedby={errors.description ? `sp-override-desc-err-${id}` : undefined}
                      className="mt-1.5 w-full rounded-md border border-input bg-transparent px-3 py-2 text-[13px] shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:opacity-50"
                    />
                    {errors.description ? (
                      <p
                        id={`sp-override-desc-err-${id}`}
                        className="mt-1 text-[11.5px] text-destructive"
                        role="alert"
                      >
                        {errors.description}
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Short note shown under the component name.{" "}
                        <span className="font-mono">
                          {draft.description.trim().length}/{MAX_DESCRIPTION}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  const domainsSection =
    mode === "edit" && page ? (
      <section>
        <MicroLabel className="block">Custom domains</MicroLabel>
        <div className="mt-3">
          <CreateDomain statusPageId={page.id} refresh={() => void refetchDomains()} />
          {domains === null ? (
            <p className="mt-3 text-[12.5px] text-muted-foreground">Loading…</p>
          ) : (
            <DomainList
              statusPageId={page.id}
              domains={domains}
              refresh={() => void refetchDomains()}
            />
          )}
        </div>
      </section>
    ) : null;

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col overflow-hidden lg:flex-row">
      {addMonitorsDialog}
      {/* Hidden logo file input — triggered from the preview header */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void uploadLogo(file);
        }}
      />

      {/* Live preview — rendered first so the controls panel sits on the right */}
      <section aria-label="Live preview" className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/40 lg:basis-auto">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-background px-3 sm:justify-between sm:px-4">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-border p-0.5">
              <Button
                type="button"
                variant={device === "desktop" ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label="Desktop preview"
                title="Desktop preview"
                aria-pressed={device === "desktop"}
                onClick={() => setDevice("desktop")}
              >
                <MonitorIcon className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant={device === "mobile" ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label="Mobile preview"
                title="Mobile preview"
                aria-pressed={device === "mobile"}
                onClick={() => setDevice("mobile")}
              >
                <Smartphone className="size-3.5" />
              </Button>
            </div>
            <div
              className="flex items-center gap-1 rounded-lg border border-border p-0.5"
              role="group"
              aria-label="Preview appearance"
            >
              <Button
                type="button"
                variant={previewMode === "light" ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label="Light preview"
                title="Light preview"
                aria-pressed={previewMode === "light"}
                onClick={() => setPreviewMode("light")}
              >
                <Sun className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant={previewMode === "dark" ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label="Dark preview"
                title="Dark preview"
                aria-pressed={previewMode === "dark"}
                onClick={() => setPreviewMode("dark")}
              >
                <Moon className="size-3.5" />
              </Button>
            </div>
          </div>
          <span className="hidden min-w-0 flex-1 truncate text-center font-mono text-[11.5px] text-muted-foreground sm:block">
            {previewUrl}
          </span>
          <span className="flex-1 sm:hidden" />
          {mode === "edit" && publicUrlBase ? (
            <>
              <a
                href={previewUrl}
                target="_blank"
                rel="noreferrer"
                aria-label="Open live page"
                title="Open live page"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <ExternalLink className="size-3" aria-hidden="true" />
                <span className="hidden sm:inline">Open live page</span>
              </a>
              <button
                type="button"
                onClick={async () => {
                  if (await copyText(`${publicUrlBase}/${page?.slug}/feed.xml`)) {
                    toast.success("Feed URL copied.");
                  } else {
                    toast.error("Could not copy the feed URL.");
                  }
                }}
                title={`${publicUrlBase}/${page?.slug}/feed.xml`}
                aria-label="Copy RSS URL"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Rss className="size-3" aria-hidden="true" />
                <span className="hidden sm:inline">Copy RSS URL</span>
              </button>
            </>
          ) : (
            <span className="shrink-0 text-[12px] text-muted-foreground">
              Draft preview
            </span>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-10">
          {/* Browser frame around the embedded page */}
          <div
            className="mx-auto w-full overflow-hidden rounded-xl border border-border bg-background shadow-sm transition-[max-width] duration-300"
            style={{ maxWidth: device === "mobile" ? 400 : 800 }}
          >
            <div className="flex items-center gap-2 border-b border-border bg-muted/50 px-3 py-2">
              <span className="flex gap-1.5" aria-hidden="true">
                <span className="size-2.5 rounded-full bg-border" />
                <span className="size-2.5 rounded-full bg-border" />
                <span className="size-2.5 rounded-full bg-border" />
              </span>
              <span className="min-w-0 flex-1 truncate rounded-md bg-background px-2 py-0.5 text-center font-mono text-[11px] text-muted-foreground">
                {previewUrl}
              </span>
            </div>
            <div className="max-h-[calc(100vh-14rem)] overflow-y-auto">
              <SpPreview
                name={name}
                slug={mode === "edit" ? (page?.slug ?? "your-page") : slug || "your-page"}
                logoSrc={logoSrc}
                accentColor={accentColor}
                backgroundColor={backgroundColor}
                announcement={announcement}
                showUpcomingMaintenance={showUpcomingMaintenance}
                upcomingMaintenance={previewUpcoming}
                monitors={previewMonitors}
                groups={mode === "edit" ? groups.map((g) => ({ id: g.id, name: g.name })) : undefined}
                incidents={previewIncidents}
                maintenanceNotices={previewMaintenanceNotices}
                theme={theme}
                mode={previewMode}
                device={device}
                interactive
                onNameChange={setName}
                onPickLogo={page ? () => fileInputRef.current?.click() : undefined}
                onLogoRemove={page ? () => void removeLogo() : undefined}
                onAdd={() => setAddOpen(true)}
                onRemove={(id) => toggle(id)}
                onReorder={reorder}
                onAssign={mode === "edit" ? setMonitorGroup : undefined}
                onAddGroup={mode === "edit" ? addGroup : undefined}
                onRenameGroup={mode === "edit" ? (id, groupName) => void renameGroup(id, groupName) : undefined}
                onRemoveGroup={mode === "edit" ? (id) => void removeGroup(id) : undefined}
                onReorderGroup={mode === "edit" ? reorderGroups : undefined}
                order={order}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Controls panel (right side) */}
      <aside aria-label="Page settings" className="flex min-h-0 flex-1 flex-col border-t border-border bg-background lg:w-[340px] lg:flex-none lg:basis-auto lg:border-t-0 lg:border-l">
        <div className="flex-1 overflow-y-auto px-5 pb-6 pt-5">
          <div className="mb-5 flex items-center justify-between gap-3">
            <Link
              href="/status-pages"
              className="inline-flex h-8 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ArrowLeft className="size-3" aria-hidden="true" />
              Status pages
            </Link>
            {mode === "edit" && page ? (
              <Link
                href={`/status-pages/${page.id}/subscribers`}
                className="inline-flex h-8 items-center text-[12.5px] text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
              >
                Subscribers
              </Link>
            ) : null}
          </div>

          <h1 className="text-[17px] font-semibold leading-none">
            {mode === "create" ? "New status page" : (page?.name ?? "Design")}
          </h1>

          {saveError && (
            <p
              role="alert"
              className="mt-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive"
            >
              {saveError}
            </p>
          )}

          <div className="mt-5 space-y-6">
            {generalSection}
            <Separator />
            {themeSection}
            <Separator />
            {brandingSection}
            <Separator />
            {announcementSection}
            <Separator />
            {overridesSection}
            {domainsSection ? (
              <>
                <Separator />
                {domainsSection}
              </>
            ) : null}
          </div>
        </div>

        {/* Sticky footer: save / cancel */}
        <div className="flex items-center justify-between gap-3 border-t border-border bg-background px-5 py-3">
          <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
            {savedAt ? (
              <>
                <Check className="size-3 text-up-text" />
                Saved
              </>
            ) : dirty ? (
              "Unsaved changes"
            ) : (
              ""
            )}
          </span>
          <span className="flex items-center gap-2">
            <Button variant="ghost" size="sm" asChild>
              <Link href="/status-pages">Cancel</Link>
            </Button>
            <Button
              size="sm"
              disabled={busy || !name.trim() || hasOverrideErrors}
              onClick={() => void save()}
            >
              {busy ? "Saving…" : mode === "create" ? "Create page" : "Save changes"}
            </Button>
          </span>
        </div>
      </aside>
    </div>
  );
}

/** Initial editable override drafts from the dashboard + public payloads. */
function buildInitialOverrideDrafts(
  page: StatusPage | undefined,
  publicPage: PublicPage | null | undefined,
): Record<string, MonitorOverrideDraft> {
  const drafts: Record<string, MonitorOverrideDraft> = {};
  for (const monitor of publicPage?.monitors ?? []) {
    drafts[monitor.id] = toOverrideDraft({
      displayName: monitor.displayName ?? null,
      description: monitor.description ?? null,
    });
  }
  for (const override of page?.monitorOverrides ?? []) {
    drafts[override.monitorId] = toOverrideDraft(override);
  }
  for (const id of page?.monitorIds ?? []) {
    if (!(id in drafts)) drafts[id] = emptyOverrideDraft();
  }
  return drafts;
}

function saveErrorMessage(code: string | undefined): string {
  switch (code) {
    case "slug_taken":
      return "This slug is already taken.";
    case "monitor_not_owned":
      return "Some selected monitors are not in this workspace.";
    case "monitor_not_on_page":
      return "Some assigned monitors are not published on this page.";
    case "group_not_found":
      return "A group referenced in an assignment no longer exists — save again after removing it.";
    case "forbidden":
      return "You don't have permission to edit status pages in this workspace.";
    case "invalid_body":
      return "Check the fields — some values are invalid (slug: 3-63 lowercase letters, digits, dashes).";
    default:
      return "Could not save the status page.";
  }
}

function groupErrorMessage(code: string | undefined): string {
  switch (code) {
    case "forbidden":
      return "You don't have permission to edit status pages in this workspace.";
    case "invalid_body":
      return "Group names must be 1-60 characters.";
    case "group_ids_must_be_permutation":
      return "Group order changed elsewhere — reload and try again.";
    case "group_not_found":
    case "monitor_not_on_page":
      return "Assignment no longer valid — reload the page.";
    default:
      return "Group change failed.";
  }
}
