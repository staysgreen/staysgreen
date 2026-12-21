"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Search } from "lucide-react";
import { SslBadge } from "@/components/ssl-badge";
import {
  StatusBadge,
  Button,
  Input,
  Checkbox,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";
import MonitorActions from "@/components/monitor-actions";
import { SnoozeIndicator } from "@/components/snooze-control";
import { ConfirmAction } from "@/components/confirm-action";
import type { Monitor } from "@/lib/api";
import {
  MONITOR_TYPE_OPTIONS,
  monitorTargetLabel,
  monitorTypeLabel,
} from "@/lib/monitor-form";

type TypeFilter = "all" | Monitor["type"];
type StatusFilter = "all" | "up" | "degraded" | "down" | "paused";
type SortKey =
  | "name-asc"
  | "name-desc"
  | "status-asc"
  | "status-desc"
  | "uptime-desc"
  | "uptime-asc";

const SORT_LABELS: Record<SortKey, string> = {
  "name-asc": "Name A–Z",
  "name-desc": "Name Z–A",
  "status-asc": "Status (issues first)",
  "status-desc": "Status (healthy first)",
  "uptime-desc": "Uptime 24h (high to low)",
  "uptime-asc": "Uptime 24h (low to high)",
};

/** down first (needs attention), then degraded, pending, up, paused. */
const STATUS_RANK: Record<Monitor["status"], number> = {
  down: 0,
  degraded: 1,
  pending: 2,
  up: 3,
  paused: 4,
};

/** healthy first order for the descending status header toggle. */
const STATUS_RANK_HEALTHY: Record<Monitor["status"], number> = {
  up: 0,
  paused: 1,
  pending: 2,
  degraded: 3,
  down: 4,
};

function sortIndicator(active: boolean, direction: "ascending" | "descending" | "none") {
  if (!active || direction === "none") return "↕";
  return direction === "ascending" ? "↑" : "↓";
}

/**
 * Selection is cleared whenever search/filters change (not on sort): selected
 * ids that fall out of the filtered view would be invisible but still acted
 * on by bulk actions, which is a worse surprise than re-selecting.
 */
export default function MonitorsList({
  monitors,
  canWrite,
}: {
  monitors: Monitor[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [rawQuery, setRawQuery] = useState("");
  const [query, setQuery] = useState("");
  const [type, setType] = useState<TypeFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<SortKey>("name-asc");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  // debounce search input
  useEffect(() => {
    const t = setTimeout(() => setQuery(rawQuery.trim().toLowerCase()), 200);
    return () => clearTimeout(t);
  }, [rawQuery]);

  // clear selection when the visible set changes (search/filters), not on sort
  const selectionKey = `${query}|${type}|${status}`;
  useEffect(() => {
    setSelected(new Set());
  }, [selectionKey]);

  const visible = useMemo(() => {
    const filtered = monitors.filter((m) => {
      if (type !== "all" && m.type !== type) return false;
      if (status !== "all" && m.status !== status) return false;
      if (query) {
        const target = monitorTargetLabel(m);
        const haystack = `${m.name} ${target}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
    const byName = (a: Monitor, b: Monitor) => a.name.localeCompare(b.name);
    return filtered.sort((a, b) => {
      switch (sort) {
        case "name-desc":
          return byName(b, a);
        case "status-asc":
          return STATUS_RANK[a.status] - STATUS_RANK[b.status] || byName(a, b);
        case "status-desc":
          return STATUS_RANK_HEALTHY[a.status] - STATUS_RANK_HEALTHY[b.status] || byName(a, b);
        case "uptime-desc":
        case "uptime-asc": {
          const ua = a.uptime24h ?? null;
          const ub = b.uptime24h ?? null;
          if (ua === null && ub === null) return byName(a, b);
          if (ua === null) return 1;
          if (ub === null) return -1;
          return (sort === "uptime-desc" ? ub - ua : ua - ub) || byName(a, b);
        }
        default:
          return byName(a, b);
      }
    });
  }, [monitors, query, type, status, sort]);

  const visibleIds = visible.map((m) => m.id);
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
  const someSelected = visibleIds.some((id) => selected.has(id));

  function toggleAll() {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(visibleIds));
    }
  }

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function runBulk(action: "pause" | "resume" | "delete") {
    setBusy(true);
    try {
      const res = await fetch("/api/monitors/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ids: [...selected] }),
      });
      if (!res.ok) {
        toast.error("Could not apply the bulk action. Please try again.");
        return;
      }
      const body = (await res.json()) as { ok: number; failed: string[] };
      const label =
        action === "delete" ? "deleted" : action === "pause" ? "paused" : "resumed";
      toast.success(
        body.failed.length > 0
          ? `${body.ok} monitor${body.ok === 1 ? "" : "s"} ${label}, ${body.failed.length} failed.`
          : `${body.ok} monitor${body.ok === 1 ? "" : "s"} ${label}.`,
      );
      setSelected(new Set());
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const selectedCount = selected.size;

  function toggleSort(key: "name" | "status" | "uptime") {
    if (key === "name") setSort(sort === "name-asc" ? "name-desc" : "name-asc");
    else if (key === "status") setSort(sort === "status-asc" ? "status-desc" : "status-asc");
    else setSort(sort === "uptime-desc" ? "uptime-asc" : "uptime-desc");
  }

  function ariaSort(key: "name" | "status" | "uptime"): "ascending" | "descending" | "none" {
    if (key === "name") {
      return sort === "name-asc" ? "ascending" : sort === "name-desc" ? "descending" : "none";
    }
    if (key === "status") {
      return sort === "status-asc" ? "ascending" : sort === "status-desc" ? "descending" : "none";
    }
    return sort === "uptime-desc" ? "descending" : sort === "uptime-asc" ? "ascending" : "none";
  }

  function isSorted(key: "name" | "status" | "uptime"): boolean {
    return ariaSort(key) !== "none";
  }

  return (
    <div className="space-y-3" aria-busy={busy || undefined}>
      {/* search + filters + sort */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-full sm:basis-auto sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search monitors"
            placeholder="Search name or target…"
            className="h-8 pl-8 text-[13px]"
            value={rawQuery}
            onChange={(e) => setRawQuery(e.target.value)}
          />
        </div>
        <Select value={type} onValueChange={(v) => setType(v as TypeFilter)}>
          <SelectTrigger aria-label="Filter by type" className="h-8 flex-1 text-[13px] sm:w-[120px] sm:flex-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {MONITOR_TYPE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
          <SelectTrigger aria-label="Filter by status" className="h-8 flex-1 text-[13px] sm:w-[120px] sm:flex-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="up">Up</SelectItem>
            <SelectItem value="degraded">Degraded</SelectItem>
            <SelectItem value="down">Down</SelectItem>
            <SelectItem value="paused">Paused</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
          <SelectTrigger aria-label="Sort monitors" className="h-8 flex-1 text-[13px] sm:w-[140px] sm:flex-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
              <SelectItem key={key} value={key}>
                {SORT_LABELS[key]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* bulk action bar (writers only, selection > 0) */}
      {canWrite && selectedCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
          <span className="text-[13px] text-muted-foreground">
            {selectedCount} selected
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void runBulk("pause")}
            >
              Pause
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void runBulk("resume")}
            >
              Resume
            </Button>
            <ConfirmAction
              trigger={
                <Button variant="destructive" size="sm" disabled={busy}>
                  Delete
                </Button>
              }
              title={`Delete ${selectedCount} monitor${selectedCount === 1 ? "" : "s"}?`}
              description="This permanently removes the selected monitors and all of their check history."
              confirmLabel="Delete"
              onConfirm={() => runBulk("delete")}
            />
          </div>
        </div>
      )}

      {/* Mobile: stacked cards (the table is a horizontal-scroll dead end at 390px) */}
      <div className="space-y-2 sm:hidden">
        {visible.length === 0 ? (
          <p className="rounded-lg border border-border bg-card py-10 text-center text-sm text-muted-foreground">
            No monitors match your filters.
          </p>
        ) : (
          visible.map((m) => {
            const target = monitorTargetLabel(m);
            return (
              <div
                key={m.id}
                data-state={selected.has(m.id) ? "selected" : undefined}
                className={`rounded-lg border border-border bg-card px-3 py-2.5 ${
                  m.status === "down"
                    ? "border-down/30"
                    : m.status === "degraded"
                      ? "border-degraded/40"
                      : ""
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {canWrite && (
                    <Checkbox
                      aria-label={`Select ${m.name}`}
                      className="mt-0.5"
                      checked={selected.has(m.id)}
                      onCheckedChange={() => toggleOne(m.id)}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Link
                        href={`/monitors/${m.id}`}
                        className="truncate text-[14px] font-medium hover:underline"
                      >
                        {m.name}
                      </Link>
                      <StatusBadge
                        status={m.isInMaintenance ? "maintenance" : m.status}
                      />
                      <SnoozeIndicator
                        snoozedUntil={m.snoozedUntil}
                        reason={m.snoozeReason}
                      />
                    </div>
                    <p className="mt-1 flex items-center gap-2 font-mono text-[12px] text-muted-foreground">
                      <span className="truncate">{target}</span>
                      {m.type === "ssl" && (
                        <SslBadge
                          sslExpiresAt={m.sslExpiresAt}
                          reminderDays={m.expiryReminderDays}
                          className="shrink-0"
                        />
                      )}
                      {m.type === "whois" && (
                        <SslBadge
                          sslExpiresAt={m.domainExpiresAt}
                          reminderDays={m.expiryReminderDays}
                          subject="domain"
                          className="shrink-0"
                        />
                      )}
                    </p>
                    <p className="mt-1 text-[11.5px] text-muted-foreground">
                      {monitorTypeLabel(m.type)} ·{" "}
                      {m.uptime24h == null ? "—" : `${m.uptime24h}%`} uptime
                      (24h) · every {m.intervalSeconds}s
                    </p>
                  </div>
                  <MonitorActions monitor={m} monitorName={m.name} compact />
                </div>
              </div>
            );
          })
        )}
      </div>

      <Card className="hidden py-0 sm:block">
        <Table aria-label="Monitors">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {canWrite && (
                <TableHead className="w-[36px] pl-3">
                  <Checkbox
                    aria-label="Select all monitors"
                    checked={someSelected && !allSelected ? "indeterminate" : allSelected}
                    onCheckedChange={() => toggleAll()}
                  />
                </TableHead>
              )}
              <TableHead className="w-[100px] pl-4" aria-sort={ariaSort("status")}>
                <button
                  type="button"
                  onClick={() => toggleSort("status")}
                  className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                >
                  Status
                  <span aria-hidden="true" className="text-[11px] text-muted-foreground">
                    {sortIndicator(isSorted("status"), ariaSort("status"))}
                  </span>
                </button>
              </TableHead>
              <TableHead aria-sort={ariaSort("name")}>
                <button
                  type="button"
                  onClick={() => toggleSort("name")}
                  className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                >
                  Name
                  <span aria-hidden="true" className="text-[11px] text-muted-foreground">
                    {sortIndicator(isSorted("name"), ariaSort("name"))}
                  </span>
                </button>
              </TableHead>
              <TableHead>Target</TableHead>
              <TableHead className="w-[90px]" aria-sort={ariaSort("uptime")}>
                <button
                  type="button"
                  onClick={() => toggleSort("uptime")}
                  className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                >
                  24h
                  <span aria-hidden="true" className="text-[11px] text-muted-foreground">
                    {sortIndicator(isSorted("uptime"), ariaSort("uptime"))}
                  </span>
                </button>
              </TableHead>
              <TableHead className="w-[80px]">Interval</TableHead>
              <TableHead className="w-[180px] pr-4 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={canWrite ? 7 : 6} className="py-10 text-center text-sm text-muted-foreground">
                  No monitors match your filters.
                </TableCell>
              </TableRow>
            ) : (
              visible.map((m) => {
                const target = monitorTargetLabel(m);
                return (
                  <TableRow
                    key={m.id}
                    data-state={selected.has(m.id) ? "selected" : undefined}
                    className={
                      m.status === "down"
                        ? "bg-down/[0.03] hover:bg-down/[0.06]"
                        : m.status === "degraded"
                          ? "bg-degraded/[0.04] hover:bg-degraded/[0.07]"
                          : undefined
                    }
                  >
                    {canWrite && (
                      <TableCell className="py-2.5 pl-3">
                        <Checkbox
                          aria-label={`Select ${m.name}`}
                          checked={selected.has(m.id)}
                          onCheckedChange={() => toggleOne(m.id)}
                        />
                      </TableCell>
                    )}
                    <TableCell className="py-2.5 pl-4">
                      <StatusBadge status={m.isInMaintenance ? "maintenance" : m.status} />
                    </TableCell>
                    <TableCell className="py-2.5 font-medium">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/monitors/${m.id}`}
                          className="transition-colors hover:underline"
                        >
                          {m.name}
                        </Link>
                        <SnoozeIndicator
                          snoozedUntil={m.snoozedUntil}
                          reason={m.snoozeReason}
                        />
                      </div>
                      <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">
                        {monitorTypeLabel(m.type)}
                      </span>
                    </TableCell>
                    <TableCell className="py-2.5 font-mono text-[12.5px] text-muted-foreground">
                      {target}
                      {m.type === "ssl" && (
                        <SslBadge
                          sslExpiresAt={m.sslExpiresAt}
                          reminderDays={m.expiryReminderDays}
                          className="ml-2"
                        />
                      )}
                      {m.type === "whois" && (
                        <SslBadge
                          sslExpiresAt={m.domainExpiresAt}
                          reminderDays={m.expiryReminderDays}
                          subject="domain"
                          className="ml-2"
                        />
                      )}
                    </TableCell>
                    <TableCell className="py-2.5 font-mono text-[12.5px] text-muted-foreground">
                      {m.uptime24h == null ? "—" : `${m.uptime24h}%`}
                    </TableCell>
                    <TableCell className="py-2.5 font-mono text-[12.5px] text-muted-foreground">
                      {m.intervalSeconds}s
                    </TableCell>
                    <TableCell className="py-2.5 pr-4 text-right">
                      <MonitorActions monitor={m} monitorName={m.name} compact />
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
