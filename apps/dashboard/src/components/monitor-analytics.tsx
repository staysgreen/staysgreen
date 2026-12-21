"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AnalyticsRange,
  MonitorAnalytics as MonitorAnalyticsData,
} from "@/lib/api";
import ResponseTimePanel from "@/components/response-time-panel";
import UptimeHeatmapCard from "@/components/uptime-heatmap";
import IncidentSummaryCard from "@/components/incident-summary";
import { MonitorAnalyticsSkeleton } from "@/components/skeletons";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@staysgreen/ui";

/**
 * Client analytics surface for the monitor detail page: fetches
 * `/api/monitors/:id/analytics?range=…` (proxied to the API), switches the
 * response-time/incident range client-side and keeps the 90-day heatmap.
 * Server-provided initial data avoids a loading flash on first paint.
 */
export default function MonitorAnalytics({
  monitorId,
  initialData,
  initialError = false,
  thresholdMs = null,
}: {
  monitorId: string;
  initialData: MonitorAnalyticsData | null;
  initialError?: boolean;
  /** Slow-response threshold; forwarded to the response-time chart reference line. */
  thresholdMs?: number | null;
}) {
  const [data, setData] = useState<MonitorAnalyticsData | null>(initialData);
  const [range, setRange] = useState<AnalyticsRange>(
    initialData?.range ?? "24h",
  );
  const [loading, setLoading] = useState(
    initialData === null && !initialError,
  );
  const [error, setError] = useState(initialData === null && initialError);
  const requestRef = useRef(0);

  const load = useCallback(
    async (nextRange: AnalyticsRange) => {
      const requestId = ++requestRef.current;
      setLoading(true);
      setError(false);
      try {
        const res = await fetch(
          `/api/monitors/${monitorId}/analytics?range=${nextRange}`,
          { cache: "no-store" },
        );
        if (!res.ok) throw new Error(String(res.status));
        const next = (await res.json()) as MonitorAnalyticsData;
        if (requestRef.current !== requestId) return;
        setData(next);
        setRange(next.range);
      } catch {
        if (requestRef.current !== requestId) return;
        setError(true);
      } finally {
        if (requestRef.current === requestId) setLoading(false);
      }
    },
    [monitorId],
  );

  useEffect(() => {
    if (initialData === null && !initialError) void load(range);
    // Only attempt an initial fetch when the server render had no data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      requestRef.current += 1;
    },
    [],
  );

  function selectRange(next: AnalyticsRange) {
    if (next === range && !error) return;
    setRange(next);
    void load(next);
  }

  if (data === null) {
    if (error) {
      return (
        <Card className="mb-4">
          <CardHeader className="border-b border-border py-3">
            <CardTitle className="text-[13px] font-medium">Analytics</CardTitle>
          </CardHeader>
          <CardContent className="flex h-40 flex-col items-center justify-center gap-3 py-4 text-sm text-muted-foreground">
            <span>Couldn&apos;t load monitor analytics.</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void load(range)}
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      );
    }
    return <MonitorAnalyticsSkeleton />;
  }

  return (
    <div aria-busy={loading}>
      {error && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground"
        >
          <span>
            Couldn&apos;t refresh analytics. Showing the last loaded data.
          </span>
          <button
            type="button"
            onClick={() => void load(range)}
            className="cursor-pointer text-foreground underline underline-offset-4"
          >
            Retry
          </button>
        </div>
      )}
      <ResponseTimePanel
        analytics={data.responseTime}
        selectedRange={range}
        rawRetentionDays={data.rawRetentionDays}
        loading={loading}
        onSelectRange={selectRange}
        onRefresh={() => void load(range)}
        thresholdMs={thresholdMs}
      />
      <UptimeHeatmapCard uptime={data.uptime} loading={loading} />
      <IncidentSummaryCard incidents={data.incidents} loading={loading} />
      <span className="sr-only" role="status">
        {loading ? "Loading analytics…" : ""}
      </span>
    </div>
  );
}
