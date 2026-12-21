"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { RefreshCw, Send } from "lucide-react";
import {
  Badge,
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from "@staysgreen/ui";
import type {
  NotificationDeliveriesPage,
  NotificationDelivery,
  NotificationDeliveryStatus,
} from "@/lib/api";
import {
  buildDeliveryQuery,
  channelTypeLabel,
  deliveryAttemptSummary,
  deliveryEventLabel,
  deliveryStatusLabel,
  formatDeliveryTime,
  hasActiveDeliveryFilters,
  retryErrorMessage,
  type DeliveryFilters,
} from "@/lib/delivery-format";

type DeliveryRow = NotificationDelivery & { pending?: boolean };

export interface DeliveryFilterOption {
  id: string;
  name: string;
}

export interface NotificationDeliveriesProps {
  initialDeliveries: NotificationDelivery[];
  initialHasMore: boolean;
  /** Initial load error shown as the error state (e.g. API unavailable). */
  initialError?: string | null;
  initialFilters?: DeliveryFilters;
  /** Channel / monitor options powering the filter selects (dedicated page). */
  channels?: DeliveryFilterOption[];
  monitors?: DeliveryFilterOption[];
  showFilters?: boolean;
  canRetry?: boolean;
  compact?: boolean;
  /** Page size fetched by this component (defaults: 20, or 5 when compact). */
  limit?: number;
  viewAllHref?: string;
  emptyTitle?: string;
  emptyDescription?: string;
}

function statusBadgeClass(pending: boolean, status: NotificationDeliveryStatus): {
  pill: string;
  dot: string;
} {
  if (pending) {
    return { pill: "border-border bg-muted text-muted-foreground", dot: "bg-muted-foreground animate-pulse" };
  }
  if (status === "success") {
    return { pill: "border-up/25 bg-up/10 text-up-text", dot: "bg-up" };
  }
  return { pill: "border-down/25 bg-down/10 text-down-text", dot: "bg-down" };
}

function DeliveryItem({
  delivery,
  canRetry,
  retrying,
  onRetry,
}: {
  delivery: DeliveryRow;
  canRetry: boolean;
  retrying: boolean;
  onRetry: (delivery: DeliveryRow) => void;
}) {
  const pending = Boolean(delivery.pending);
  const failed = !pending && delivery.status === "failed";
  const badge = statusBadgeClass(pending, delivery.status);
  const monitor = delivery.payload?.monitor;
  const monitorLabel =
    monitor?.name ??
    (delivery.monitorId ? `Monitor ${delivery.monitorId.slice(0, 8)}` : null);

  return (
    <li className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11.5px] font-medium ${badge.pill}`}
          >
            <span aria-hidden="true" className={`size-1.5 rounded-full ${badge.dot}`} />
            {pending ? "Sending…" : deliveryStatusLabel(delivery.status)}
          </span>
          <Badge variant="outline" className="text-[11px]">
            {deliveryEventLabel(delivery.eventType)}
          </Badge>
          <span className="min-w-0 break-words text-[13.5px] font-medium">
            {delivery.channelName}
          </span>
          <span className="text-[11.5px] text-muted-foreground">
            {channelTypeLabel(delivery.channelType)}
          </span>
          {delivery.retriedFromId && !pending ? (
            <Badge variant="secondary" className="text-[10.5px]">
              Retry
            </Badge>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
          {monitorLabel ? (
            delivery.monitorId && !pending ? (
              <Link
                href={`/monitors/${delivery.monitorId}`}
                className="font-medium text-foreground/80 underline-offset-4 hover:underline"
              >
                {monitorLabel}
              </Link>
            ) : (
              <span className="font-medium text-foreground/80">{monitorLabel}</span>
            )
          ) : (
            <span>{delivery.eventType === "test" ? "Channel test" : "—"}</span>
          )}
          <span aria-hidden="true">·</span>
          <time
            dateTime={delivery.createdAt}
            title={delivery.createdAt}
            className="font-mono text-[11.5px]"
          >
            {formatDeliveryTime(delivery.createdAt)}
          </time>
          {!pending && (
            <>
              <span aria-hidden="true">·</span>
              <span>{deliveryAttemptSummary(delivery)}</span>
            </>
          )}
        </div>

        {failed && delivery.errorMessage ? (
          <p className="rounded-md border border-down/25 bg-down/5 px-2.5 py-1.5 font-mono text-[11.5px] leading-relaxed break-words text-down-text">
            {delivery.errorMessage}
          </p>
        ) : null}
      </div>

      {canRetry && !pending ? (
        <div className="flex shrink-0 items-center">
          <Button
            variant="outline"
            size="sm"
            disabled={retrying}
            onClick={() => onRetry(delivery)}
            aria-label={`Retry delivery to ${delivery.channelName}`}
          >
            {retrying ? "Retrying…" : "Retry"}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function DeliverySkeletonRows({ compact }: { compact: boolean }) {
  const count = compact ? 2 : 3;
  return (
    <div role="status" aria-label="Loading notification deliveries" className="divide-y divide-border">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-4 w-28" />
            </div>
            <Skeleton className="h-3.5 w-64 max-w-full" />
          </div>
          <Skeleton className="h-7 w-16" />
        </div>
      ))}
    </div>
  );
}

/**
 * Delivery history list with optional filter bar, pagination, loading/empty/
 * error states and optimistic manual retry with toasts. Used on the dedicated
 * settings page, channel settings and monitor detail (compact variant).
 */
export default function NotificationDeliveries({
  initialDeliveries,
  initialHasMore,
  initialError = null,
  initialFilters = {},
  channels = [],
  monitors = [],
  showFilters = false,
  canRetry = false,
  compact = false,
  limit = compact ? 5 : 20,
  viewAllHref,
  emptyTitle,
  emptyDescription,
}: NotificationDeliveriesProps) {
  const filterId = useId();
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>(initialDeliveries);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loadedCount, setLoadedCount] = useState(initialDeliveries.length);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filters, setFilters] = useState<DeliveryFilters>(initialFilters);
  const [retryingIds, setRetryingIds] = useState<Set<string>>(() => new Set());

  // Server re-renders (e.g. router.refresh after a channel test-send) are
  // authoritative for the initial page; keep client state in sync.
  useEffect(() => {
    setDeliveries(initialDeliveries);
    setHasMore(initialHasMore);
    setLoadedCount(initialDeliveries.length);
    setError(initialError);
  }, [initialDeliveries, initialHasMore, initialError]);

  const activeFilters = hasActiveDeliveryFilters(filters);

  async function fetchDeliveries(
    nextFilters: DeliveryFilters,
    offset: number,
    append: boolean,
  ): Promise<void> {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/notification-deliveries?${buildDeliveryQuery(nextFilters, limit, offset)}`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        setError(
          res.status === 401
            ? "Session expired. Reload the page to sign in again."
            : "We couldn't load notification deliveries.",
        );
        return;
      }
      const page = (await res.json()) as NotificationDeliveriesPage;
      const rows = Array.isArray(page.deliveries) ? page.deliveries : [];
      if (append) {
        setDeliveries((prev) => {
          const existing = new Set(prev.filter((d) => !d.pending).map((d) => d.id));
          return [...prev.filter((d) => !d.pending), ...rows.filter((row) => !existing.has(row.id))];
        });
        setLoadedCount((count) => count + rows.length);
      } else {
        setDeliveries(rows);
        setLoadedCount(rows.length);
      }
      setHasMore(Boolean(page.hasMore));
    } catch {
      setError("We couldn't load notification deliveries. Check your connection and try again.");
    } finally {
      if (append) setLoadingMore(false);
      else setLoading(false);
    }
  }

  function syncUrl(nextFilters: DeliveryFilters): void {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (nextFilters.channelId) params.set("channelId", nextFilters.channelId);
    if (nextFilters.monitorId) params.set("monitorId", nextFilters.monitorId);
    if (nextFilters.incidentId) params.set("incidentId", nextFilters.incidentId);
    if (nextFilters.status) params.set("status", nextFilters.status);
    if (nextFilters.event) params.set("event", nextFilters.event);
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
    );
  }

  function updateFilter<K extends keyof DeliveryFilters>(
    key: K,
    value: DeliveryFilters[K],
  ): void {
    const next: DeliveryFilters = { ...filters, [key]: value };
    if (!value) delete next[key];
    setFilters(next);
    setActionError(null);
    syncUrl(next);
    void fetchDeliveries(next, 0, false);
  }

  function clearFilters(): void {
    const next: DeliveryFilters = {};
    setFilters(next);
    setActionError(null);
    syncUrl(next);
    void fetchDeliveries(next, 0, false);
  }

  function loadMore(): void {
    if (loadingMore || !hasMore) return;
    void fetchDeliveries(filters, loadedCount, true);
  }

  async function retryDelivery(row: DeliveryRow): Promise<void> {
    if (row.pending || retryingIds.has(row.id)) return;
    const sourceId = row.id;
    setActionError(null);
    setRetryingIds((prev) => new Set(prev).add(sourceId));
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: DeliveryRow = {
      ...row,
      id: tempId,
      retriedFromId: sourceId,
      status: row.status,
      httpStatus: null,
      errorMessage: null,
      attemptCount: 1,
      durationMs: 0,
      createdAt: new Date().toISOString(),
      pending: true,
    };
    setDeliveries((prev) => [optimistic, ...prev]);
    try {
      const res = await fetch(`/api/notification-deliveries/${encodeURIComponent(sourceId)}/retry`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        delivery?: NotificationDelivery | null;
      };
      if (!res.ok) {
        setDeliveries((prev) => prev.filter((d) => d.id !== tempId));
        const message = retryErrorMessage(body.error, res.status);
        setActionError(message);
        toast.error(message);
        return;
      }
      const created = body.delivery ?? null;
      if (created) {
        setDeliveries((prev) => prev.map((d) => (d.id === tempId ? created : d)));
      } else {
        setDeliveries((prev) => prev.filter((d) => d.id !== tempId));
        void fetchDeliveries(filters, 0, false);
      }
      if (body.ok) {
        toast.success(`Notification re-sent via "${row.channelName}".`);
      } else {
        const message = created?.errorMessage ?? body.error ?? "delivery failed";
        setActionError(`Retry failed: ${message}`);
        toast.error(`Retry failed: ${message}`);
      }
    } catch {
      setDeliveries((prev) => prev.filter((d) => d.id !== tempId));
      const message = "Retry failed. Check your connection and try again.";
      setActionError(message);
      toast.error(message);
    } finally {
      setRetryingIds((prev) => {
        const next = new Set(prev);
        next.delete(sourceId);
        return next;
      });
    }
  }

  const channelOptions = [...channels];
  if (filters.channelId && !channelOptions.some((c) => c.id === filters.channelId)) {
    channelOptions.push({ id: filters.channelId, name: "Unknown channel" });
  }
  const monitorOptions = [...monitors];
  if (filters.monitorId && !monitorOptions.some((m) => m.id === filters.monitorId)) {
    monitorOptions.push({ id: filters.monitorId, name: "Unknown monitor" });
  }

  const resolvedEmptyTitle =
    emptyTitle ?? (activeFilters ? "No matching deliveries" : "No notification deliveries yet");
  const resolvedEmptyDescription =
    emptyDescription ??
    (activeFilters
      ? "Try clearing or changing the filters."
      : compact
        ? "Notifications sent through your channels will appear here."
        : "When an incident notification or channel test is sent, its delivery result appears here.");

  return (
    <div aria-busy={loading}>
      {actionError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 border-b border-border bg-down/10 px-4 py-2.5 text-[12.5px] text-down-text"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="shrink-0 font-medium underline underline-offset-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {showFilters && (
        <div className="border-b border-border px-4 py-3">
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <div className="grid gap-1.5">
              <Label htmlFor={`${filterId}-channel`} className="text-[11.5px] text-muted-foreground">
                Channel
              </Label>
              <Select
                value={filters.channelId ?? "all"}
                onValueChange={(v) => updateFilter("channelId", v === "all" ? undefined : v)}
              >
                <SelectTrigger id={`${filterId}-channel`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All channels</SelectItem>
                  {channelOptions.map((channel) => (
                    <SelectItem key={channel.id} value={channel.id}>
                      {channel.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor={`${filterId}-monitor`} className="text-[11.5px] text-muted-foreground">
                Monitor
              </Label>
              <Select
                value={filters.monitorId ?? "all"}
                onValueChange={(v) => updateFilter("monitorId", v === "all" ? undefined : v)}
              >
                <SelectTrigger id={`${filterId}-monitor`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All monitors</SelectItem>
                  {monitorOptions.map((monitor) => (
                    <SelectItem key={monitor.id} value={monitor.id}>
                      {monitor.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor={`${filterId}-status`} className="text-[11.5px] text-muted-foreground">
                Status
              </Label>
              <Select
                value={filters.status ?? "all"}
                onValueChange={(v) =>
                  updateFilter("status", v === "all" ? undefined : (v as NotificationDeliveryStatus))
                }
              >
                <SelectTrigger id={`${filterId}-status`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="success">Success</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor={`${filterId}-event`} className="text-[11.5px] text-muted-foreground">
                Event
              </Label>
              <Select
                value={filters.event ?? "all"}
                onValueChange={(v) =>
                  updateFilter(
                    "event",
                    v === "all" ? undefined : (v as DeliveryFilters["event"]),
                  )
                }
              >
                <SelectTrigger id={`${filterId}-event`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All events</SelectItem>
                  <SelectItem value="incident_opened">Incident opened</SelectItem>
                  <SelectItem value="incident_resolved">Incident resolved</SelectItem>
                  <SelectItem value="incident_reminder">Incident reminder</SelectItem>
                  <SelectItem value="test">Test send</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {activeFilters && (
            <div className="mt-2 flex justify-end">
              <Button variant="ghost" size="xs" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <DeliverySkeletonRows compact={compact} />
      ) : error ? (
        <div role="alert" className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <span className="flex size-9 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
            <RefreshCw className="size-4" aria-hidden="true" />
          </span>
          <p className="text-[13px] font-medium">Couldn&apos;t load deliveries</p>
          <p className="max-w-sm text-[12.5px] text-muted-foreground">{error}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void fetchDeliveries(filters, 0, false)}
          >
            Try again
          </Button>
        </div>
      ) : deliveries.length === 0 ? (
        <div
          className={`flex flex-col items-center gap-2 px-4 text-center ${compact ? "py-8" : "py-12"}`}
        >
          <span className="flex size-9 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
            <Send className="size-4" aria-hidden="true" />
          </span>
          <p className="text-[13px] font-medium">{resolvedEmptyTitle}</p>
          <p className="max-w-sm text-[12.5px] text-muted-foreground">
            {resolvedEmptyDescription}
          </p>
        </div>
      ) : (
        <ul aria-label="Notification deliveries" className="divide-y divide-border">
          {deliveries.map((delivery) => (
            <DeliveryItem
              key={delivery.id}
              delivery={delivery}
              canRetry={canRetry}
              retrying={retryingIds.has(delivery.id)}
              onRetry={(row) => void retryDelivery(row)}
            />
          ))}
        </ul>
      )}

      {!loading && !error && (viewAllHref || (!compact && (hasMore || loadingMore))) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
          {!compact && hasMore ? (
            <Button variant="ghost" size="sm" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          ) : (
            <span />
          )}
          {viewAllHref ? (
            <Link
              href={viewAllHref}
              className="ml-auto text-[12.5px] font-medium underline-offset-4 hover:underline"
            >
              View all deliveries →
            </Link>
          ) : null}
        </div>
      )}
    </div>
  );
}
