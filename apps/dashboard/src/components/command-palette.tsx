"use client";

import { Command, defaultFilter } from "cmdk";
import {
  Activity,
  Building2,
  Clock,
  LogIn,
  LogOut,
  Moon,
  PanelTop,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import {
  useEffect,
  useSyncExternalStore,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import type { Monitor } from "@/lib/api";
import { normalizeWorkspaces, type Workspace } from "@/lib/workspaces";
import { cn } from "@staysgreen/ui";

/*
 * Command palette (⌘K / Ctrl+K) — cmdk inside a Radix dialog, styled with the
 * same Geist tokens as the existing dialogs (bg-popover, ring-foreground/10,
 * rounded-xl). Mounted once in the dashboard root layout; all data (workspace
 * list, current monitor) is fetched lazily on first open through the existing
 * /api/* Next proxies — server components stay untouched.
 */

/* ------------------------------------------------------------------ */
/* Tiny module store so the header trigger and the palette (rendered   */
/* in different trees) share the open state without context providers. */
/* ------------------------------------------------------------------ */

let paletteOpen = false;
let lastFocused: HTMLElement | null = null;
const paletteListeners = new Set<() => void>();

function setPaletteOpen(next: boolean) {
  if (paletteOpen === next) return;
  if (next) {
    // Remember the focused element (header trigger, an input, …) so it can be
    // restored after the palette closes.
    lastFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }
  paletteOpen = next;
  for (const listener of paletteListeners) listener();
}

/** Open the palette from anywhere (mobile menu, shortcuts). */
export function openCommandPalette() {
  setPaletteOpen(true);
}

/**
 * Radix restores focus on close, but when the palette was opened by keyboard
 * (no trigger element) focus can land on <body>. Put it back on the element
 * that was focused before opening. Retry while the closing animation is still
 * playing: during exit the (unmounting) dialog input keeps focus, and only
 * after unmount does focus fall to <body>.
 */
function restoreFocusAfterClose() {
  const attempt = (delay: number) => {
    setTimeout(() => {
      const active = document.activeElement;
      if ((!active || active === document.body) && lastFocused?.isConnected) {
        lastFocused.focus();
      } else if (delay < 400) {
        attempt(delay + 200);
      }
    }, delay);
  };
  attempt(120);
}

/**
 * cmdk's fuzzy scorer gives small non-zero scores to unrelated items
 * (e.g. "side" → "Workspace settings" at 0.13), which then shadow the real
 * match sitting in a later group. Cut the long tail: only strong matches
 * (≥ 0.5) survive filtering.
 */
const paletteFilter: NonNullable<
  React.ComponentProps<typeof Command>["filter"]
> = (value, search, keywords) => {
  if (!search) return 1;
  const score = defaultFilter(value, search, keywords);
  return score >= 0.5 ? score : 0;
};

function usePaletteOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      paletteListeners.add(listener);
      return () => paletteListeners.delete(listener);
    },
    () => paletteOpen,
    () => false,
  );
}

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

type MonitorStub = Pick<Monitor, "id" | "name" | "status">;

function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      aria-hidden="true"
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-[4px] border border-border bg-muted px-1 font-sans text-[10.5px] font-medium text-muted-foreground",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

const ITEM_CLASS =
  "group flex cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] text-foreground outline-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground";

const GROUP_CLASS =
  "[&_[cmdk-group-heading]]:micro-label [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5";

function ItemIcon({ icon: Icon }: { icon: typeof Search }) {
  return (
    <Icon
      className="size-3.5 shrink-0 text-muted-foreground group-data-[selected=true]:text-accent-foreground/70"
      aria-hidden="true"
    />
  );
}

function ItemHint({ children }: { children: ReactNode }) {
  return (
    <span className="ml-auto truncate text-[11px] text-muted-foreground">
      {children}
    </span>
  );
}

/** Command.Item with the shared Geist item styling baked in. */
function Item({
  className,
  ...props
}: React.ComponentProps<typeof Command.Item>) {
  return <Command.Item className={cn(ITEM_CLASS, className)} {...props} />;
}

/* ------------------------------------------------------------------ */
/* Header trigger: search-style button (icon + "Search…" hint + ⌘K)    */
/* ------------------------------------------------------------------ */

export function PaletteTrigger() {
  return (
    <button
      type="button"
      onClick={() => setPaletteOpen(true)}
      title="Search (⌘K)"
      data-testid="palette-trigger"
      className="inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-[13px] text-muted-foreground transition-colors hover:border-input hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50"
    >
      <Search className="size-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">Search…</span>
      <span className="sr-only sm:hidden">Open command menu</span>
      <Kbd className="hidden sm:inline-flex">⌘K</Kbd>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* The palette itself                                                  */
/* ------------------------------------------------------------------ */

export function CommandPalette({ authenticated }: { authenticated: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const open = usePaletteOpen();

  // Lazily-fetched context: workspace list (first open) and, when the user is
  // on a monitor detail page, that monitor's stub for Pause/Resume/Delete.
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [monitor, setMonitor] = useState<MonitorStub | null>(null);
  const [isDark, setIsDark] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const monitorId =
    pathname.match(/^\/monitors\/(?!new\b)([^/]+)$/)?.[1] ?? null;

  const close = () => setPaletteOpen(false);
  const go = (href: string) => {
    close();
    router.push(href);
  };

  /* Global ⌘K / Ctrl+K toggle (works regardless of focus). */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(!paletteOpen);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* "g m" / "g s" / "g w" goto-chords (ignored while typing in fields). */
  useEffect(() => {
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const CHORDS: Record<string, string> = {
      m: "/",
      s: "/status-pages",
      w: "/workspaces",
      ",": "/settings/general",
    };
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || paletteOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable='true'], [role='dialog']",
        )
      )
        return;
      const key = e.key.toLowerCase();
      if (key === "g") {
        pending = true;
        clearTimeout(timer);
        timer = setTimeout(() => (pending = false), 1200);
        return;
      }
      if (!pending) return;
      pending = false;
      clearTimeout(timer);
      const dest = CHORDS[key];
      if (dest) {
        e.preventDefault();
        router.push(dest);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [router]);

  /* Lazy data: workspace list once, monitor stub on every open. */
  useEffect(() => {
    if (!open || workspaces) return;
    let cancelled = false;
    fetch("/api/workspaces")
      .then((r) => (r.ok ? r.json() : []))
      .then((ws: unknown) => {
        if (!cancelled) setWorkspaces(normalizeWorkspaces(ws));
      })
      .catch(() => {
        if (!cancelled) setWorkspaces([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, workspaces]);

  useEffect(() => {
    if (!open || !monitorId) return;
    // Context actions read the SSR'd detail page (title + status badge) — the
    // /api/monitors/[id] proxy only exposes PATCH/DELETE, so no extra fetch
    // and no API surface change. Failure here just hides the Actions group.
    const h1 = document.querySelector("h1");
    const row = h1?.parentElement;
    const labels = ["up", "degraded", "down", "paused", "pending", "maintenance"];
    const badge = row
      ? [...row.querySelectorAll("span")].find(
          (s) =>
            s.children.length === 1 &&
            labels.includes(s.textContent?.trim() ?? ""),
        )
      : null;
    const status = badge?.textContent?.trim();
    if (status && labels.includes(status)) {
      setMonitor({
        id: monitorId,
        name: h1?.textContent?.trim() ?? "Monitor",
        status: (status === "maintenance" ? "up" : status) as MonitorStub["status"],
      });
    } else {
      setMonitor(null);
    }
  }, [open, monitorId]);

  useEffect(() => {
    if (open) setIsDark(document.documentElement.classList.contains("dark"));
    else restoreFocusAfterClose();
  }, [open]);

  /* ---------------------------------------------------------------- */

  async function patchMonitorStatus(status: "paused" | "pending") {
    if (!monitor) return;
    setBusy("monitor-status");
    const res = await fetch(`/api/monitors/${monitor.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    });
    setBusy(null);
    close();
    if (!res.ok) {
      toast.error("Could not update the monitor. Please try again.");
      return;
    }
    toast.success(status === "paused" ? "Monitor paused." : "Monitor resumed.");
    setMonitor({ ...monitor, status });
    router.refresh();
  }

  async function deleteMonitor() {
    if (!monitor) return;
    const res = await fetch(`/api/monitors/${monitor.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Could not delete the monitor. Please try again.");
      return;
    }
    setMonitor(null);
    toast.success("Monitor deleted.");
    router.push("/");
    router.refresh();
  }

  async function switchWorkspace(id: string) {
    setBusy(`ws-${id}`);
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: id }),
    });
    setBusy(null);
    close();
    if (!res.ok) {
      toast.error("Could not switch workspace. Please try again.");
      return;
    }
    toast.success("Workspace switched.");
    router.push("/");
    router.refresh();
  }

  async function logout() {
    close();
    const res = await fetch("/api/auth/logout", { method: "POST" });
    if (!res.ok) {
      toast.error("Could not log out. Please try again.");
      return;
    }
    router.push("/login");
    router.refresh();
  }

  function toggleTheme() {
    const next = isDark ? "light" : "dark";
    localStorage.setItem("theme", next);
    document.documentElement.classList.toggle("dark", next === "dark");
    setIsDark(!isDark);
    close();
  }

  return (
    <>
      <Command.Dialog
        open={open}
        onOpenChange={setPaletteOpen}
        label="Command menu"
        loop
        filter={paletteFilter}
        overlayClassName="fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
        contentClassName="fixed left-1/2 top-[10vh] z-50 w-full max-w-[calc(100%-2rem)] -translate-x-1/2 overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 sm:max-w-lg"
      >
        {/* Search input */}
        <div className="flex items-center gap-2.5 border-b border-border px-3.5">
          <Search
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <Command.Input
            aria-label="Search commands"
            placeholder="Type a command or search…"
            className="h-11 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <Kbd>Esc</Kbd>
        </div>

        <Command.List className="max-h-[min(380px,55vh)] overflow-y-auto overscroll-contain p-1.5">
          {workspaces === null ? (
            <Command.Loading className="py-9 text-center text-sm text-muted-foreground">
              Loading…
            </Command.Loading>
          ) : null}
          <Command.Empty className="py-9 text-center text-sm text-muted-foreground">
            No results found.
          </Command.Empty>

          {/* ---- Navigation ---- */}
          <Command.Group heading="Navigation" className={GROUP_CLASS}>
            <Item value="Monitors" onSelect={() => go("/")}>
              <ItemIcon icon={Activity} />
              Monitors
            </Item>
            <Item value="New monitor" onSelect={() => go("/monitors/new")}>
              <ItemIcon icon={Plus} />
              New monitor
            </Item>
            <Item value="Status pages" onSelect={() => go("/status-pages")}>
              <ItemIcon icon={PanelTop} />
              Status pages
            </Item>
            <Item
              value="New status page"
              onSelect={() => go("/status-pages/new")}
            >
              <ItemIcon icon={Plus} />
              New status page
            </Item>
            <Item
              value="Maintenance windows"
              onSelect={() => go("/maintenance")}
            >
              <ItemIcon icon={Clock} />
              Maintenance windows
            </Item>
            <Item value="Workspaces" onSelect={() => go("/workspaces")}>
              <ItemIcon icon={Building2} />
              Workspaces
            </Item>
            <Item
              value="Workspace settings"
              onSelect={() => go("/settings/general")}
            >
              <ItemIcon icon={Settings} />
              Workspace settings
              <ItemHint>active workspace</ItemHint>
            </Item>
            {authenticated ? (
              <Item value="Log out" keywords={["sign out", "session"]} onSelect={() => void logout()}>
                <ItemIcon icon={LogOut} />
                Log out
              </Item>
            ) : (
              <Item value="Log in" keywords={["sign in", "session"]} onSelect={() => go("/login")}>
                <ItemIcon icon={LogIn} />
                Log in
              </Item>
            )}
          </Command.Group>

          {/* ---- Monitor actions (context: /monitors/[id]) ---- */}
          {monitor ? (
            <Command.Group
              heading={`Actions — ${monitor.name}`}
              className={GROUP_CLASS}
              value="monitor-actions"
            >
              <Item
                value="Edit monitor"
                onSelect={() => go(`/monitors/${monitor.id}/edit`)}
              >
                <ItemIcon icon={Pencil} />
                Edit monitor
              </Item>
              <Item
                value={monitor.status === "paused" ? "Resume monitor" : "Pause monitor"}
                disabled={busy === "monitor-status"}
                onSelect={() => void patchMonitorStatus(monitor.status === "paused" ? "pending" : "paused")}
              >
                <ItemIcon icon={monitor.status === "paused" ? Play : Pause} />
                {monitor.status === "paused" ? "Resume monitor" : "Pause monitor"}
              </Item>
              <Item
                value="Delete monitor"
                className="text-down-text data-[selected=true]:bg-accent"
                onSelect={() => {
                  close();
                  setConfirmDelete(true);
                }}
              >
                <ItemIcon icon={Trash2} />
                Delete monitor…
              </Item>
            </Command.Group>
          ) : null}

          {/* ---- Theme ---- */}
          <Command.Group heading="Theme" className={GROUP_CLASS}>
            <Item
              value={isDark ? "Switch to light theme" : "Switch to dark theme"}
              keywords={["dark mode", "light mode", "appearance"]}
              onSelect={toggleTheme}
            >
              <ItemIcon icon={isDark ? Sun : Moon} />
              {isDark ? "Switch to light theme" : "Switch to dark theme"}
            </Item>
          </Command.Group>

          {/* ---- Workspaces (lazy) ---- */}
          {workspaces && workspaces.length > 0 ? (
            <Command.Group heading="Workspaces" className={GROUP_CLASS}>
              {workspaces.map((ws) => (
                <Item
                  key={ws.id}
                  value={`workspace-${ws.id}`}
                  keywords={[ws.name, ws.role]}
                  disabled={busy === `ws-${ws.id}`}
                  onSelect={() => void switchWorkspace(ws.id)}
                >
                  <ItemIcon icon={Building2} />
                  <span className="truncate">{ws.name}</span>
                  <ItemHint>{ws.role}</ItemHint>
                </Item>
              ))}
            </Command.Group>
          ) : null}
        </Command.List>

        {/* Footer hints (incl. goto-chords, which fire when the palette is closed) */}
        <div className="flex items-center gap-3.5 border-t border-border bg-muted/40 px-3.5 py-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> Navigate
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>Enter</Kbd> Select
          </span>
          <span className="hidden items-center gap-1 sm:inline-flex">
            <Kbd>g</Kbd> then <Kbd>m</Kbd>
            <Kbd>s</Kbd>
            <Kbd>w</Kbd>
            <Kbd>,</Kbd> Go to
          </span>
          <span className="ml-auto inline-flex items-center gap-1 font-mono text-[10.5px]">
            ⌘K
          </span>
        </div>
      </Command.Dialog>

      {/* Delete flows through the shared ConfirmAction dialog so the
          destructive-confirm UX is identical to the inline buttons. It is
          controlled (open/onOpenChange) so the palette can hand off to it
          after closing itself; the trigger is never clicked. */}
      {monitor ? (
        <ConfirmAction
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          trigger={<span aria-hidden="true" className="hidden" />}
          title="Delete this monitor?"
          description="This permanently removes the monitor and all of its check history."
          confirmLabel="Delete"
          onConfirm={deleteMonitor}
        />
      ) : null}
    </>
  );
}
