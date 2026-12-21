"use client";

/*
 * Notification bell (in-app notification center). Client component: the
 * unread badge is fetched on mount, on window focus, and on a slow 60s
 * interval (documented trade-off — no websocket/SSE for a bell this small).
 * Opening the panel lazily fetches the newest events through the existing
 * /api/notifications proxy; every mutation (mark read / mark all read) is a
 * plain POST to the same proxies, so the session cookie stays server-side.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  CalendarClock,
  CircleCheck,
  TriangleAlert,
  UserPlus,
  UserRoundCog,
} from "lucide-react";
import type { UserEvent } from "@/lib/api";
import { cn } from "@staysgreen/ui";

const ICONS: Record<string, { icon: typeof Bell; className?: string }> = {
  "incident.opened": { icon: TriangleAlert, className: "text-down" },
  "incident.resolved": { icon: CircleCheck, className: "text-up" },
  "invite.accepted": { icon: UserPlus },
  "member.role_changed": { icon: UserRoundCog },
  "maintenance.created": { icon: CalendarClock },
  "system.worker_stale": { icon: TriangleAlert, className: "text-down" },
  "system.worker_recovered": { icon: CircleCheck, className: "text-up" },
};

function eventIcon(type: string) {
  const known = ICONS[type] ?? { icon: Bell };
  return known;
}

/** "now", "5m ago", "2h ago", "3d ago" — coarse is all a bell needs. */
function relativeTime(iso: string): string {
  const seconds = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function NotificationBell({ className }: { className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [events, setEvents] = useState<UserEvent[] | null>(null);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const refreshCount = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications/unread-count");
      if (!res.ok) return;
      const body = (await res.json()) as { count?: number };
      setUnread(body.count ?? 0);
    } catch {
      // bell badge is best-effort; failures just leave the last value
    }
  }, []);

  const loadEvents = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/notifications?limit=20");
      const body = (await res.json().catch(() => null)) as { events?: UserEvent[] } | null;
      setEvents(body?.events ?? []);
      setUnread((body?.events ?? []).filter((e) => e.readAt === null).length);
    } catch {
      setEvents([]);
    } finally {
      setBusy(false);
    }
  }, []);

  // badge: on mount + window focus + 60s interval (no live push for the bell)
  useEffect(() => {
    void refreshCount();
    const onFocus = () => void refreshCount();
    window.addEventListener("focus", onFocus);
    const interval = setInterval(() => void refreshCount(), 60_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(interval);
    };
  }, [refreshCount]);

  // lazy list fetch on first open
  useEffect(() => {
    if (open && events === null) void loadEvents();
  }, [open, events, loadEvents]);

  // close on outside click / Escape / navigation
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function markRead(event: UserEvent) {
    const wasUnread = event.readAt === null;
    setEvents((prev) => prev?.map((e) => (e.id === event.id ? { ...e, readAt: e.readAt ?? new Date().toISOString() } : e)) ?? prev);
    setUnread((n) => Math.max(0, n - (wasUnread ? 1 : 0)));
    if (wasUnread) {
      await fetch(`/api/notifications/${event.id}/read`, { method: "POST" }).catch(() => undefined);
      void refreshCount();
    }
  }

  async function openEvent(event: UserEvent) {
    setOpen(false);
    void markRead(event);
    if (event.link) {
      router.push(event.link);
      router.refresh();
    }
  }

  async function markAllRead() {
    setUnread(0);
    setEvents((prev) => prev?.map((e) => ({ ...e, readAt: e.readAt ?? new Date().toISOString() })) ?? prev);
    await fetch("/api/notifications/read-all", { method: "POST" }).catch(() => undefined);
    void refreshCount();
  }

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={
          unread > 0 ? `Notifications, ${unread} unread` : "Notifications"
        }
        title="Notifications"
        aria-expanded={open}
        aria-controls="notification-panel"
        className="relative inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1"
      >
        <Bell className="size-4" aria-hidden="true" />
        {unread > 0 ? (
          <span
            data-testid="bell-unread-badge"
            className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium leading-none text-primary-foreground"
          >
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          id="notification-panel"
          data-testid="bell-panel"
          role="region"
          aria-label="Notifications"
          className="fixed inset-x-2 top-14 z-50 overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-3 sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
            <span className="text-[13px] font-semibold tracking-tight">Notifications</span>
            {unread > 0 ? (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                Mark all read
              </button>
            ) : null}
          </div>

          <div className="max-h-[70vh] overflow-y-auto overscroll-contain p-1.5 sm:max-h-96">
            {events === null ? (
              <div role="status" className="py-9 text-center text-sm text-muted-foreground">
                {busy ? "Loading…" : "No notifications."}
              </div>
            ) : events.length === 0 ? (
              <div className="py-9 text-center text-sm text-muted-foreground">
                You&apos;re all caught up.
              </div>
            ) : (
              events.map((event) => {
                const { icon: Icon, className: iconClass } = eventIcon(event.type);
                return (
                  <button
                    key={event.id}
                    type="button"
                    data-testid="bell-event"
                    onClick={() => void openEvent(event)}
                    className={cn(
                      "group flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
                      event.readAt === null && "bg-muted/40",
                    )}
                  >
                    <Icon className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground", iconClass)} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      {event.readAt === null ? (
                        <span className="sr-only">Unread: </span>
                      ) : null}
                      <span className="block truncate font-medium text-foreground">{event.title}</span>
                      {event.body ? (
                        <span className="mt-0.5 block line-clamp-2 text-muted-foreground">{event.body}</span>
                      ) : null}
                      {event.link ? (
                        <span className="mt-0.5 block text-[11px] text-foreground/70 underline underline-offset-2 group-hover:underline">
                          View
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 pt-0.5 text-[11px] text-muted-foreground">
                      {relativeTime(event.createdAt)}
                      {event.readAt === null ? (
                        <span aria-hidden="true" className="mt-1 block size-1.5 rounded-full bg-blue-500" />
                      ) : null}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {unread > 0 ? `${unread} unread notification${unread === 1 ? "" : "s"}` : "No unread notifications"}
      </span>
    </div>
  );
}
