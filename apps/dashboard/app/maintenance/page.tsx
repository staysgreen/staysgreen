import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { apiFetch, type MaintenanceWindow, type Monitor } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import NewWindowButton from "./new-window-button";
import WindowActions from "./window-actions";
import {
  StatusBadge,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";
import { MonitorTabs } from "@/components/monitor-tabs";

export const metadata: Metadata = {
  title: "Maintenance windows",
};

export const dynamic = "force-dynamic";

const WEEK_MS = 604_800_000;

/**
 * Is a window silencing monitors at `now`? Mirrors the pure evaluator in
 * packages/db (isWindowActive) — the dashboard has no db dependency.
 */
function isActiveAt(win: MaintenanceWindow, now: Date): boolean {
  const nowSec = Math.floor(now.getTime() / 1000);
  const startSec = Math.floor(new Date(win.startsAt).getTime() / 1000);
  const endSec = Math.floor(new Date(win.endsAt).getTime() / 1000);
  if (win.recurrence === "weekly") {
    if (nowSec < startSec) return false;
    return (nowSec - startSec) % 604_800 < endSec - startSec;
  }
  return nowSec >= startSec && nowSec < endSec;
}

function windowState(win: MaintenanceWindow, now: Date): "active" | "upcoming" | "ended" {
  if (isActiveAt(win, now)) return "active";
  if (win.recurrence === "weekly") {
    // weekly templates never really "end" — upcoming until the first cycle
    return new Date(win.startsAt).getTime() > now.getTime() ? "upcoming" : "active";
  }
  return new Date(win.endsAt).getTime() <= now.getTime() ? "ended" : "upcoming";
}

function fmt(iso: string): string {
  return new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function MaintenancePage() {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const [windowsRes, monitorsRes] = await Promise.all([
    apiFetch("/v1/maintenance-windows"),
    apiFetch("/v1/monitors"),
  ]);
  if (windowsRes.status === 401) redirect("/login");

  const windows = (windowsRes.ok ? ((await windowsRes.json()) as MaintenanceWindow[]) : []);
  const monitors = (monitorsRes.ok ? ((await monitorsRes.json()) as Monitor[]) : []);

  const now = new Date();
  const active = windows.filter((w) => windowState(w, now) === "active").length;
  const upcoming = windows.filter((w) => windowState(w, now) === "upcoming").length;
  const byId = new Map(monitors.map((m) => [m.id, m]));

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <MonitorTabs />

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div>
          <h1 className="text-[22px] font-semibold leading-none">
            Maintenance windows
          </h1>
          <p className="mt-2 text-[13px] text-muted-foreground">
            {windows.length} windows
            {windows.length > 0 && (
              <>
                {" "}
                · <span className="text-maintenance-text">{active} active</span>
                {upcoming > 0 && <> · {upcoming} upcoming</>}
              </>
            )}
          </p>
        </div>
        <NewWindowButton monitors={monitors} />
      </div>

      {windows.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">
              No maintenance windows scheduled.
            </p>
            <p className="max-w-sm text-[13px] text-muted-foreground">
              During a window, checks keep running but no incidents open and no
              notifications fire — the public status page shows maintenance
              instead of downtime.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
      {/* Mobile: stacked cards */}
      <div className="space-y-2 sm:hidden">
        {windows.map((w) => {
          const state = windowState(w, now);
          const scoped =
            w.monitorIds == null || w.monitorIds.length === 0
              ? "all monitors"
              : w.monitorIds.length === 1
                ? (byId.get(w.monitorIds[0]!)?.name ?? "1 monitor")
                : `${w.monitorIds.length} monitors`;
          return (
            <div
              key={w.id}
              className="rounded-lg border border-border bg-card px-3 py-3"
            >
              <div className="flex items-center gap-2">
                <StatusBadge
                  status={
                    state === "active"
                      ? "maintenance"
                      : state === "upcoming"
                        ? "pending"
                        : "paused"
                  }
                />
                <span className="line-clamp-2 min-w-0 flex-1 text-[14px] font-medium">
                  {w.name}
                </span>
                {w.recurrence === "weekly" && (
                  <span className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    weekly
                  </span>
                )}
              </div>
              <p className="mt-1.5 font-mono text-[12px] text-muted-foreground">
                {fmt(w.startsAt)} → {fmt(w.endsAt)}
              </p>
              <p className="mt-0.5 text-[12px] text-muted-foreground">{scoped}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <WindowActions win={w} monitors={monitors} />
              </div>
            </div>
          );
        })}
      </div>

      <Card className="hidden py-0 sm:block">
          <Table aria-label="Maintenance windows">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[110px] pl-4">State</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Schedule</TableHead>
                <TableHead className="hidden sm:table-cell">Scope</TableHead>
                <TableHead className="w-[160px] pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {windows.map((w) => {
                const state = windowState(w, now);
                const scoped =
                  w.monitorIds == null || w.monitorIds.length === 0
                    ? "all monitors"
                    : w.monitorIds.length === 1
                      ? (byId.get(w.monitorIds[0]!)?.name ?? "1 monitor")
                      : `${w.monitorIds.length} monitors`;
                return (
                  <TableRow key={w.id}>
                    <TableCell className="py-2.5 pl-4">
                      <StatusBadge
                        status={
                          state === "active" ? "maintenance" : state === "upcoming" ? "pending" : "paused"
                        }
                      />
                    </TableCell>
                    <TableCell className="py-2.5 font-medium">{w.name}</TableCell>
                    <TableCell className="py-2.5 font-mono text-[12.5px] text-muted-foreground">
                      {fmt(w.startsAt)} → {fmt(w.endsAt)}
                      {w.recurrence === "weekly" && (
                        <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-[11px]">
                          weekly
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden py-2.5 text-[13px] text-muted-foreground sm:table-cell">
                      {scoped}
                    </TableCell>
                    <TableCell className="py-2.5 pr-4 text-right">
                      <WindowActions win={w} monitors={monitors} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
        </>
      )}

      <p className="mt-4 text-[12.5px] text-muted-foreground">
        Weekly windows repeat every 7 days starting at the first occurrence, with
        the same time and duration (max 7 days long).{" "}
        <Link href="/" className="underline underline-offset-4">
          Back to monitors
        </Link>
      </p>
    </div>
  );
}
