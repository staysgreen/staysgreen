"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Download,
  RefreshCw,
  Search,
  Send,
  Trash2,
  UserMinus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";
import {
  buildExportPath,
  buildSubscribersQuery,
  formatSubscriberDate,
  formatSubscriberDay,
  SUBSCRIBERS_PAGE_SIZE,
  subscriberActionError,
  subscriberRange,
  subscriberStatusBadgeClass,
  subscriberStatusLabel,
  subscribersPageCount,
  type StatusPageSubscriber,
  type SubscriberStatusFilter,
  type SubscribersResponse,
} from "@/lib/subscribers";

const TABS: Array<{ value: SubscriberStatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "confirmed", label: "Confirmed" },
  { value: "pending", label: "Pending" },
  { value: "unsubscribed", label: "Unsubscribed" },
];

function SubscriberStatusBadge({ status }: { status: StatusPageSubscriber["status"] }) {
  return (
    <Badge
      variant="outline"
      className={`h-5 rounded-full px-2 text-[11px] font-medium ${subscriberStatusBadgeClass(status)}`}
    >
      {subscriberStatusLabel(status)}
    </Badge>
  );
}

function activityText(row: StatusPageSubscriber): string {
  if (row.unsubscribedAt) return `Unsubscribed ${formatSubscriberDay(row.unsubscribedAt)}`;
  if (row.confirmedAt) return `Confirmed ${formatSubscriberDay(row.confirmedAt)}`;
  return "Awaiting confirmation";
}

function activityTitle(row: StatusPageSubscriber): string {
  if (row.unsubscribedAt) return `Unsubscribed ${formatSubscriberDate(row.unsubscribedAt)}`;
  if (row.confirmedAt) return `Confirmed ${formatSubscriberDate(row.confirmedAt)}`;
  return "Awaiting confirmation";
}

export function SubscribersManager({
  page,
  initialData,
  canManage,
  emailAvailable,
}: {
  page: { id: string; name: string; slug: string };
  initialData: SubscribersResponse | null;
  canManage: boolean;
  emailAvailable: boolean;
}) {
  const [data, setData] = useState<SubscribersResponse | null>(initialData);
  const [status, setStatus] = useState<SubscriberStatusFilter>("all");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const lastLoadedKey = useRef<string>(initialData ? "all||0|0" : "");
  const requestSeq = useRef(0);

  // Debounce the search box; reset to page 0 whenever the filter changes.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPageIndex(0);
    }, 280);
    return () => clearTimeout(timer);
  }, [query]);

  function changeStatus(next: SubscriberStatusFilter) {
    if (next === status) return;
    setStatus(next);
    setPageIndex(0);
  }

  useEffect(() => {
    const key = `${status}|${debouncedQuery}|${pageIndex}|${reloadToken}`;
    if (key === lastLoadedKey.current) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    const qs = buildSubscribersQuery({ status, q: debouncedQuery, page: pageIndex });
    fetch(`/api/status-pages/${encodeURIComponent(page.id)}/subscribers?${qs}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("load_failed");
        const body = (await res.json()) as SubscribersResponse;
        if (seq !== requestSeq.current) return;
        lastLoadedKey.current = key;
        setData(body);
        if (body.items.length === 0 && body.total > 0 && pageIndex > 0) {
          setPageIndex(Math.max(0, subscribersPageCount(body.total) - 1));
        }
      })
      .catch(() => {
        if (seq !== requestSeq.current) return;
        setError("Could not load subscribers. Check your connection and try again.");
      })
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false);
      });
  }, [status, debouncedQuery, pageIndex, reloadToken, page.id]);

  const counts = data?.counts ?? { all: 0, confirmed: 0, pending: 0, unsubscribed: 0 };
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const range = subscriberRange(total, pageIndex);
  const pageCount = subscribersPageCount(total);
  const hasFilters = status !== "all" || debouncedQuery.length > 0;
  const exportHref = useMemo(
    () => buildExportPath(page.id, { status, q: debouncedQuery }),
    [page.id, status, debouncedQuery],
  );

  function refresh() {
    setReloadToken((n) => n + 1);
  }

  function clearFilters() {
    setStatus("all");
    setQuery("");
    setDebouncedQuery("");
    setPageIndex(0);
  }

  async function postAction(
    row: StatusPageSubscriber,
    action: "resend-confirmation" | "unsubscribe",
  ): Promise<boolean> {
    const key = `${row.id}:${action}`;
    setBusyKey(key);
    try {
      const res = await fetch(
        `/api/status-pages/${encodeURIComponent(page.id)}/subscribers/${encodeURIComponent(row.id)}/${action}`,
        { method: "POST" },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(subscriberActionError(body.error));
        return false;
      }
      return true;
    } catch {
      toast.error("Network error. Please try again.");
      return false;
    } finally {
      setBusyKey(null);
    }
  }

  async function resend(row: StatusPageSubscriber) {
    const ok = await postAction(row, "resend-confirmation");
    if (ok) toast.success(`Confirmation e-mail sent to ${row.email}.`);
  }

  async function unsubscribe(row: StatusPageSubscriber) {
    const ok = await postAction(row, "unsubscribe");
    if (ok) {
      toast.success(`${row.email} unsubscribed.`);
      refresh();
    }
  }

  async function remove(row: StatusPageSubscriber) {
    const key = `${row.id}:delete`;
    setBusyKey(key);
    try {
      const res = await fetch(
        `/api/status-pages/${encodeURIComponent(page.id)}/subscribers/${encodeURIComponent(row.id)}`,
        { method: "DELETE" },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(subscriberActionError(body.error));
        return;
      }
      toast.success(`${row.email} deleted.`);
      refresh();
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setBusyKey(null);
    }
  }

  function renderActions(row: StatusPageSubscriber, compact = false) {
    if (!canManage) return null;
    const rowBusy = busyKey?.startsWith(`${row.id}:`);
    return (
      <span className={compact ? "mt-2.5 flex flex-wrap gap-1.5" : "inline-flex flex-nowrap justify-end gap-1.5"}>
        {row.status === "pending" && (
          <Button
            variant="outline"
            size="sm"
            disabled={rowBusy || !emailAvailable}
            title={!emailAvailable ? "E-mail is disabled on this server (SMTP_HOST not set)" : undefined}
            onClick={() => void resend(row)}
          >
            <Send data-icon="inline-start" />
            {busyKey === `${row.id}:resend-confirmation` ? "Sending…" : "Resend"}
          </Button>
        )}
        {row.status !== "unsubscribed" && (
          <ConfirmAction
            trigger={
              <Button variant="outline" size="sm" disabled={rowBusy}>
                <UserMinus data-icon="inline-start" />
                Unsubscribe
              </Button>
            }
            title="Unsubscribe this address?"
            description={`${row.email} will immediately stop receiving incident e-mails from "${page.name}". You can delete the row afterwards or they can subscribe again.`}
            confirmLabel="Unsubscribe"
            onConfirm={() => unsubscribe(row)}
          />
        )}
        <ConfirmAction
          trigger={
            <Button variant="destructive" size="sm" disabled={rowBusy}>
              <Trash2 data-icon="inline-start" />
              Delete
            </Button>
          }
          title="Delete this subscriber?"
          description={`${row.email} will be permanently removed from "${page.name}". This cannot be undone; use Unsubscribe if you only want to stop e-mails while keeping the record.`}
          confirmLabel="Delete"
          onConfirm={() => remove(row)}
        />
      </span>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      <div className="mb-6">
        <Link
          href="/status-pages"
          className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3" />
          Status pages
        </Link>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold leading-none">
              <span className="[overflow-wrap:anywhere]">{page.name}</span> subscribers
            </h1>
            <p className="mt-2 text-[13px] text-muted-foreground">
              {counts.all} total · {counts.confirmed} confirmed · {counts.pending} pending ·{" "}
              {counts.unsubscribed} unsubscribed
            </p>
          </div>
          {canManage && (
            <Button variant="outline" size="sm" asChild>
              <a href={exportHref} download>
                <Download data-icon="inline-start" />
                Export CSV
              </a>
            </Button>
          )}
        </div>
        {!canManage && (
          <p className="mt-2 text-[12px] text-muted-foreground">
            Read-only view — workspace owners and admins can resend confirmations, unsubscribe,
            delete subscribers and export CSV.
          </p>
        )}
      </div>

      {!emailAvailable && (
        <p
          className="mb-4 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground"
          data-testid="subscribers-email-disabled"
        >
          Outgoing e-mail is disabled on this server (SMTP_HOST not set). Confirmation e-mails
          cannot be sent until SMTP is configured.
        </p>
      )}

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label="Filter subscribers by status"
          className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5"
        >
          {TABS.map((tab) => {
            const active = status === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                aria-pressed={active}
                onClick={() => changeStatus(tab.value)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12.5px] transition-colors ${
                  active
                    ? "border-foreground bg-foreground font-medium text-background"
                    : "border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                }`}
              >
                {tab.label}
                <span className={`font-mono text-[11px] ${active ? "opacity-80" : "opacity-70"}`}>
                  {counts[tab.value]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-[260px]">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by e-mail…"
            aria-label="Search subscribers by e-mail"
            className="h-8 pl-8 pr-8 text-[13px]"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {error && !data ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button variant="outline" size="sm" onClick={refresh}>
              <RefreshCw data-icon="inline-start" />
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : !data ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">Could not load subscribers.</p>
            <Button variant="outline" size="sm" onClick={refresh}>
              <RefreshCw data-icon="inline-start" />
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : counts.all === 0 && !hasFilters ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-16 text-center">
            <p className="text-sm font-medium">No subscribers yet</p>
            <p className="max-w-sm text-[13px] text-muted-foreground">
              Visitors can subscribe from the public status page. New addresses stay{" "}
              <strong>pending</strong> until they click the confirmation link.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {items.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
                <p className="text-sm font-medium">No subscribers match these filters</p>
                <p className="text-[13px] text-muted-foreground">
                  Try a different status or search term.
                </p>
                <Button variant="outline" size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Mobile: stacked cards */}
              <div className="space-y-2 md:hidden">
                {items.map((row) => (
                  <div
                    key={row.id}
                    className="rounded-lg border border-border bg-card px-3 py-3"
                    data-testid="subscriber-card"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 font-mono text-[12.5px] [overflow-wrap:anywhere]">
                        {row.email}
                      </p>
                      <SubscriberStatusBadge status={row.status} />
                    </div>
                    <p className="mt-1.5 text-[11.5px] text-muted-foreground">
                      Added {formatSubscriberDate(row.createdAt)} · {activityTitle(row)}
                    </p>
                    {renderActions(row, true)}
                  </div>
                ))}
              </div>

              <Card className={`hidden py-0 md:block ${loading ? "opacity-70 transition-opacity" : ""}`}>
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-4">E-mail</TableHead>
                      <TableHead className="w-[105px]">Status</TableHead>
                      <TableHead className="w-[110px]">Added</TableHead>
                      <TableHead className="w-[180px]">Activity</TableHead>
                      {canManage && (
                        <TableHead className="w-[330px] pr-4 text-right">
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((row) => (
                      <TableRow key={row.id} data-testid="subscriber-row">
                        <TableCell className="max-w-[240px] py-2.5 pl-4 font-mono text-[12.5px]">
                          <span className="block truncate" title={row.email}>
                            {row.email}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5">
                          <SubscriberStatusBadge status={row.status} />
                        </TableCell>
                        <TableCell
                          className="py-2.5 text-[12.5px] text-muted-foreground"
                          title={formatSubscriberDate(row.createdAt)}
                        >
                          {formatSubscriberDay(row.createdAt)}
                        </TableCell>
                        <TableCell
                          className="py-2.5 text-[12.5px] text-muted-foreground"
                          title={activityTitle(row)}
                        >
                          {activityText(row)}
                        </TableCell>
                        {canManage && (
                          <TableCell className="whitespace-nowrap py-2.5 pr-4 text-right">
                            {renderActions(row)}
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            </>
          )}

          {total > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12px] text-muted-foreground">
                Showing {range.from}–{range.to} of {total}
                {loading ? " · loading…" : ""}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pageIndex === 0 || loading}
                  onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                >
                  Previous
                </Button>
                <span className="text-[12px] text-muted-foreground">
                  Page {pageIndex + 1} of {pageCount}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pageIndex + 1 >= pageCount || loading}
                  onClick={() => setPageIndex((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
          {error && data && (
            <p className="mt-3 text-[12px] text-down-text" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}
