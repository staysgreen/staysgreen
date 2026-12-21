"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type {
  AnalyticsRange,
  ResponseTimeAnalytics,
  ResponseTrendPoint,
} from "@/lib/api";
import {
  Stat,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
} from "@staysgreen/ui";

export const RESPONSE_RANGES = [
  "24h",
  "7d",
  "30d",
] as const satisfies readonly AnalyticsRange[];

const CHART_HEIGHT = 236;
const PAD = { top: 16, right: 18, bottom: 28, left: 48 };

function fmtMs(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${Math.round(v)} ms`;
}

function fmtAxisMs(v: number): string {
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}s`;
  return `${Math.round(v)}`;
}

/** Smallest "nice" step ≥ v — keeps axis labels clean without wasting headroom. */
function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.floor(Math.log10(v));
  const base = 10 ** exp;
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (m * base >= v) return m * base;
  }
  return 10 * base;
}

function fmtTooltipDate(start: string, granularity: "hour" | "day"): string {
  const d = new Date(start);
  if (granularity === "hour") {
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return d.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function fmtBucketLabel(start: string, granularity: "hour" | "day"): string {
  const d = new Date(start);
  if (granularity === "hour") {
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function ResponseTimePanel({
  analytics,
  selectedRange,
  rawRetentionDays,
  loading,
  onSelectRange,
  onRefresh,
  thresholdMs = null,
}: {
  analytics: ResponseTimeAnalytics;
  selectedRange: AnalyticsRange;
  rawRetentionDays: number;
  loading: boolean;
  onSelectRange: (range: AnalyticsRange) => void;
  onRefresh: () => void;
  /** Optional slow-response threshold; drawn as a reference line on the chart. */
  thresholdMs?: number | null;
}) {
  const { points, summary, range, granularity } = analytics;
  const hasChecks = points.some((p) => p.total > 0);
  const hasResponse = points.some((p) => p.avgMs !== null || p.p95Ms !== null);

  const note =
    summary.p95Ms !== null
      ? summary.p95Complete
        ? "Average response time comes from hourly rollups; p95 comes from raw checks retained for the full range."
        : `Average response time comes from hourly rollups; p95 comes from raw checks retained for the last ${rawRetentionDays} day${rawRetentionDays === 1 ? "" : "s"}. Older buckets have no p95.`
      : hasChecks
        ? `No raw response-time samples in this range (raw checks are kept for ${rawRetentionDays} day${rawRetentionDays === 1 ? "" : "s"}).`
        : "Average response time comes from hourly rollups; p95 comes from raw checks.";

  return (
    <Card className="mb-4" aria-busy={loading}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3">
        <CardTitle as="h2" className="text-[13px] font-medium">Response time</CardTitle>
        <div className="flex items-center gap-1">
          <div
            className="flex items-center gap-1"
            role="group"
            aria-label="Response time range"
          >
            {RESPONSE_RANGES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onSelectRange(r)}
                className={cn(
                  "chip cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  r === selectedRange && "chip-active",
                )}
                aria-pressed={r === selectedRange}
                title={`Show response time for the last ${r}`}
              >
                {r}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onRefresh}
            title="Refresh response time data"
            aria-label="Refresh response time data"
            aria-busy={loading || undefined}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-[var(--radius)] border border-border text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RefreshCw
              className={cn("size-3", loading && "animate-spin")}
              aria-hidden="true"
            />
          </button>
        </div>
      </CardHeader>
      <CardContent
        className={cn(
          "py-4 transition-opacity",
          loading && "opacity-60",
        )}
        aria-busy={loading || undefined}
      >
        <div className="mb-5 flex flex-wrap items-center gap-x-9 gap-y-4">
          <Stat
            label={`avg · ${range}`}
            value={summary.avgMs !== null ? fmtMs(summary.avgMs) : "–"}
          />
          <Stat
            label="p95 · raw checks"
            value={summary.p95Ms !== null ? fmtMs(summary.p95Ms) : "–"}
          />
          <Stat
            label={`uptime · ${range}`}
            value={summary.uptime !== null ? `${summary.uptime}%` : "–"}
          />
          <Stat
            label="checks"
            value={summary.total > 0 ? String(summary.total) : "–"}
          />
          <span className="micro-label ml-auto hidden sm:block">
            {summary.p95Samples > 0
              ? `${summary.p95Samples} raw samples`
              : "no raw samples"}
          </span>
        </div>

        {!hasResponse ? (
          <div className="flex h-40 flex-col items-center justify-center gap-1 px-4 text-center text-sm text-muted-foreground">
            {hasChecks ? (
              <span>No response times recorded in this range.</span>
            ) : (
              <span>
                No response-time data yet — waiting for the worker.
              </span>
            )}
          </div>
        ) : (
          <ResponseTimeChart
            points={points}
            range={range}
            granularity={granularity}
            loading={loading}
            thresholdMs={thresholdMs}
          />
        )}

        {hasChecks && (
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
            {note}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Hand-rolled SVG chart: average line from hourly rollups, dashed p95 line
// from raw checks (gaps where raw data was pruned), slow-check threshold and
// bucket markers, hover/focus/keyboard tooltip + visually hidden data table.
// No chart library.
// ---------------------------------------------------------------------------

interface SeriesPoint {
  i: number;
  v: number;
}

function buildSegments(
  points: readonly ResponseTrendPoint[],
  key: "avgMs" | "p95Ms",
): SeriesPoint[][] {
  const segments: SeriesPoint[][] = [];
  let current: SeriesPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const value = points[i]![key];
    if (value !== null) {
      current.push({ i, v: value });
    } else if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

function ResponseTimeChart({
  points,
  range,
  granularity,
  loading,
  thresholdMs,
}: {
  points: ResponseTrendPoint[];
  range: AnalyticsRange;
  granularity: "hour" | "day";
  loading: boolean;
  thresholdMs: number | null;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const chartId = useId().replace(/:/g, "");
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      setWidth(Math.max(0, Math.floor(w)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = points.length;
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = CHART_HEIGHT - PAD.top - PAD.bottom;

  const hasThreshold =
    thresholdMs != null && Number.isFinite(thresholdMs) && thresholdMs > 0;

  const yMax = useMemo(() => {
    let max = 0;
    for (const p of points) {
      if (p.avgMs !== null) max = Math.max(max, p.avgMs);
      if (p.p95Ms !== null) max = Math.max(max, p.p95Ms);
    }
    if (thresholdMs != null && Number.isFinite(thresholdMs)) {
      max = Math.max(max, thresholdMs);
    }
    return niceCeil(max > 0 ? max * 1.08 : 1);
  }, [points, thresholdMs]);

  const xAt = useCallback(
    (i: number) =>
      n <= 1 ? PAD.left + plotW / 2 : PAD.left + (i / (n - 1)) * plotW,
    [n, plotW],
  );
  const yAt = useCallback(
    (ms: number) =>
      PAD.top + plotH - (Math.min(ms, yMax) / yMax) * plotH,
    [plotH, yMax],
  );

  const avgSegments = useMemo(() => buildSegments(points, "avgMs"), [points]);
  const p95Segments = useMemo(() => buildSegments(points, "p95Ms"), [points]);

  const linePath = useCallback(
    (seg: SeriesPoint[]) =>
      seg
        .map(
          (p, idx) =>
            `${idx === 0 ? "M" : "L"}${xAt(p.i).toFixed(1)} ${yAt(p.v).toFixed(1)}`,
        )
        .join(" "),
    [xAt, yAt],
  );

  const yTicks = useMemo(() => {
    const steps = 4;
    return Array.from(
      { length: steps + 1 },
      (_, i) => (yMax / steps) * (steps - i),
    );
  }, [yMax]);

  const desiredTicks = width < 420 ? 4 : 6;
  const xTickIndices = useMemo(() => {
    if (n === 0) return [];
    if (n <= desiredTicks) return Array.from({ length: n }, (_, i) => i);
    const set = new Set<number>();
    for (let k = 0; k < desiredTicks; k++) {
      set.add(Math.round((k / (desiredTicks - 1)) * (n - 1)));
    }
    return [...set].sort((a, b) => a - b);
  }, [n, desiredTicks]);

  const onMouseMove = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (svg === null || n === 0) return;
      if (n === 1) {
        setActive(0);
        return;
      }
      const rect = svg.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const ratio = (px - PAD.left) / Math.max(1, plotW);
      const idx = Math.min(
        n - 1,
        Math.max(0, Math.round(ratio * (n - 1))),
      );
      setActive(idx);
    },
    [n, plotW],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<SVGSVGElement>) => {
      if (n === 0) return;
      if (
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        e.key === "Home" ||
        e.key === "End"
      ) {
        e.preventDefault();
        setActive((cur) => {
          if (e.key === "Home") return 0;
          if (e.key === "End") return n - 1;
          if (cur === null) return n - 1;
          return Math.max(
            0,
            Math.min(n - 1, cur + (e.key === "ArrowRight" ? 1 : -1)),
          );
        });
      } else if (e.key === "Escape") {
        setActive(null);
      }
    },
    [n],
  );

  const activePoint =
    active !== null && active >= 0 && active < points.length
      ? points[active]!
      : null;
  const activeX = active !== null ? xAt(active) : 0;
  const activeY =
    activePoint !== null
      ? activePoint.avgMs !== null
        ? yAt(activePoint.avgMs)
        : activePoint.p95Ms !== null
          ? yAt(activePoint.p95Ms)
          : PAD.top + plotH - 4
      : 0;
  const activeIsSlow = (activePoint?.slow ?? 0) > 0;

  // width is only known after mount (ResizeObserver) — placeholder until then
  if (width === 0) {
    return (
      <div
        ref={wrapRef}
        className={cn("w-full", loading && "opacity-50")}
        style={{ height: CHART_HEIGHT }}
      />
    );
  }

  return (
    <div
      ref={wrapRef}
      className={cn("relative w-full", loading && "opacity-50")}
    >
      <svg
        ref={svgRef}
        width={width}
        height={CHART_HEIGHT}
        role="img"
        tabIndex={0}
        aria-label={`Response time trend for the last ${range}. Use left and right arrow keys to inspect individual time buckets.`}
        aria-describedby={`${chartId}-hint`}
        className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        onMouseMove={onMouseMove}
        onMouseLeave={() => {
          if (document.activeElement !== svgRef.current) setActive(null);
        }}
        onFocus={() =>
          setActive((cur) => cur ?? (n > 0 ? n - 1 : null))
        }
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
      >
        <title>
          {`Response time trend for the last ${range}. Average and p95 response time in milliseconds per ${granularity === "hour" ? "hour" : "day"}.`}
        </title>
        <defs>
          <linearGradient
            id={`${chartId}-area`}
            x1="0"
            y1="0"
            x2="0"
            y2="1"
          >
            <stop
              offset="0%"
              stopColor="var(--chart-1)"
              stopOpacity="0.14"
            />
            <stop
              offset="100%"
              stopColor="var(--chart-1)"
              stopOpacity="0"
            />
          </linearGradient>
        </defs>

        {/* horizontal grid + y labels */}
        {yTicks.map((v) => (
          <g key={v}>
            <line
              x1={PAD.left}
              x2={PAD.left + plotW}
              y1={yAt(v)}
              y2={yAt(v)}
              stroke="var(--border)"
              strokeWidth="1"
            />
            <text
              x={PAD.left - 8}
              y={yAt(v) + 3}
              textAnchor="end"
              fontSize="10"
              fontFamily="var(--font-geist-mono), ui-monospace, monospace"
              fill="var(--muted-foreground)"
            >
              {fmtAxisMs(v)}
            </text>
          </g>
        ))}

        {/* average area + line (breaks at empty buckets) */}
        {avgSegments.map((seg, idx) => {
          if (seg.length < 2) {
            const p = seg[0]!;
            return (
              <circle
                key={`avg-dot-${idx}`}
                cx={xAt(p.i)}
                cy={yAt(p.v)}
                r="2.5"
                fill="var(--chart-1)"
              />
            );
          }
          const first = seg[0]!;
          const last = seg[seg.length - 1]!;
          const baseY = PAD.top + plotH;
          const area = `${linePath(seg)} L${xAt(last.i).toFixed(1)} ${baseY.toFixed(1)} L${xAt(first.i).toFixed(1)} ${baseY.toFixed(1)} Z`;
          return (
            <g key={`avg-${idx}`}>
              <path d={area} fill={`url(#${chartId}-area)`} />
              <path
                d={linePath(seg)}
                fill="none"
                stroke="var(--chart-1)"
                strokeWidth="1.6"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
          );
        })}

        {/* p95 line from raw checks (dashed, breaks where data is absent) */}
        {p95Segments.map((seg, idx) => {
          if (seg.length < 2) {
            const p = seg[0]!;
            return (
              <circle
                key={`p95-dot-${idx}`}
                cx={xAt(p.i)}
                cy={yAt(p.v)}
                r="2"
                fill="var(--chart-2)"
              />
            );
          }
          return (
            <path
              key={`p95-${idx}`}
              d={linePath(seg)}
              fill="none"
              stroke="var(--chart-2)"
              strokeWidth="1.3"
              strokeDasharray="4 4"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          );
        })}

        {/* slow-response threshold reference line */}
        {hasThreshold && (
          <g>
            <line
              x1={PAD.left}
              x2={PAD.left + plotW}
              y1={yAt(thresholdMs!)}
              y2={yAt(thresholdMs!)}
              stroke="var(--status-degraded)"
              strokeWidth="1"
              strokeDasharray="4 3"
            />
            <text
              x={PAD.left + plotW - 4}
              y={Math.max(PAD.top + 9, yAt(thresholdMs!) - 4)}
              textAnchor="end"
              fontSize="9.5"
              fontFamily="var(--font-geist-mono), ui-monospace, monospace"
              fill="var(--status-degraded-text)"
            >
              {fmtMs(thresholdMs!)}
            </text>
          </g>
        )}

        {/* buckets containing slow successful checks (raw) */}
        {points.map((p, i) =>
          (p.slow ?? 0) > 0 && p.avgMs !== null ? (
            <circle
              key={`slow-${p.start}`}
              cx={xAt(i)}
              cy={yAt(p.avgMs)}
              r="3"
              fill="var(--status-degraded)"
              stroke="var(--card)"
              strokeWidth="1"
            />
          ) : null,
        )}

        {/* x labels */}
        {xTickIndices.map((i) => {
          const p = points[i]!;
          const anchor =
            i === 0 ? "start" : i === n - 1 ? "end" : "middle";
          const x = xAt(i);
          return (
            <text
              key={p.start}
              x={x}
              y={CHART_HEIGHT - 6}
              textAnchor={anchor}
              fontSize="10"
              fontFamily="var(--font-geist-mono), ui-monospace, monospace"
              fill="var(--muted-foreground)"
            >
              {granularity === "hour"
                ? new Date(p.start).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : new Date(p.start).toLocaleDateString([], {
                    month: "short",
                    day: "numeric",
                  })}
            </text>
          );
        })}

        {/* active guide + point */}
        {activePoint !== null && (
          <g>
            <line
              x1={activeX}
              x2={activeX}
              y1={PAD.top}
              y2={PAD.top + plotH}
              stroke="var(--muted-foreground)"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
            <circle
              cx={activeX}
              cy={activeY}
              r="3.5"
              fill="var(--card)"
              stroke={
                activeIsSlow
                  ? "var(--status-degraded)"
                  : "var(--chart-1)"
              }
              strokeWidth="2"
            />
          </g>
        )}
      </svg>

      <p id={`${chartId}-hint`} className="sr-only">
        Use the left and right arrow keys to move between time buckets; Home
        and End jump to the first and last bucket.
      </p>

      {/* tooltip */}
      {activePoint !== null && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border border-border bg-popover px-2.5 py-2 text-[12px] shadow-sm"
          style={{
            left: Math.min(
              Math.max(activeX - 88, 4),
              Math.max(4, width - 180),
            ),
            top:
              activeY > 104
                ? activeY - 96
                : Math.min(CHART_HEIGHT - 96, activeY + 16),
            width: 176,
          }}
          aria-hidden="true"
        >
          <div className="font-mono text-[11px] text-muted-foreground">
            {fmtTooltipDate(activePoint.start, granularity)}
          </div>
          {activePoint.total === 0 ? (
            <div className="mt-0.5 text-muted-foreground">
              No checks in this bucket
            </div>
          ) : (
            <div className="mt-0.5 space-y-0.5 font-mono text-[12px]">
              <div>
                avg{" "}
                <span className="font-medium text-foreground">
                  {activePoint.avgMs !== null
                    ? fmtMs(activePoint.avgMs)
                    : "–"}
                </span>
              </div>
              <div>
                p95{" "}
                <span className="font-medium text-foreground">
                  {activePoint.p95Ms !== null
                    ? fmtMs(activePoint.p95Ms)
                    : "–"}
                </span>
              </div>
              <div className="text-[11px] text-muted-foreground">
                {activePoint.ok}/{activePoint.total} ok ·{" "}
                {activePoint.uptime !== null
                  ? `${activePoint.uptime}%`
                  : "–"}
              </div>
              {(activePoint.slow ?? 0) > 0 && (
                <div className="text-[11px] text-degraded-text">
                  {activePoint.slow} slow check
                  {activePoint.slow === 1 ? "" : "s"} (raw)
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* legend */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span
            aria-hidden="true"
            className="inline-block h-[2px] w-4 rounded-full bg-chart-1"
          />
          average (rollups)
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span
            aria-hidden="true"
            className="inline-block w-4 border-t border-dashed border-chart-2"
          />
          p95 (raw checks)
        </span>
        {hasThreshold && (
          <>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                aria-hidden="true"
                className="inline-block w-4 border-t border-dashed border-degraded"
              />
              threshold {fmtMs(thresholdMs!)}
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                aria-hidden="true"
                className="inline-block size-1.5 rounded-full bg-degraded"
              />
              slow buckets (raw)
            </span>
          </>
        )}
        <span className="ml-auto whitespace-nowrap">
          {granularity === "hour" ? "hourly buckets" : "daily buckets"}
        </span>
      </div>

      {/* accessible tabular fallback */}
      <table className="sr-only">
        <caption>
          Response time data for the last {range}
        </caption>
        <thead>
          <tr>
            <th scope="col">Bucket</th>
            <th scope="col">Average</th>
            <th scope="col">p95</th>
            <th scope="col">Checks</th>
            <th scope="col">Slow</th>
            <th scope="col">Uptime</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.start}>
              <td>{fmtBucketLabel(p.start, granularity)}</td>
              <td>{p.avgMs !== null ? fmtMs(p.avgMs) : "no data"}</td>
              <td>{p.p95Ms !== null ? fmtMs(p.p95Ms) : "no data"}</td>
              <td>{p.total}</td>
              <td>{p.slow !== null ? p.slow : "no data"}</td>
              <td>{p.uptime !== null ? `${p.uptime}%` : "no data"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
