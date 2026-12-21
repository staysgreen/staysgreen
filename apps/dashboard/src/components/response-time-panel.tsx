"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { Check, ChecksWindow, UptimeWindows } from "@/lib/api";
import {
  Stat,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
} from "@staysgreen/ui";

const RANGES = ["1h", "24h", "7d"] as const satisfies readonly ChecksWindow[];
type Range = (typeof RANGES)[number];

const RANGE_MS: Record<Range, number> = {
  "1h": 3_600_000,
  "24h": 86_400_000,
  "7d": 604_800_000,
};

const CHART_HEIGHT = 220;
const PAD = { top: 14, right: 16, bottom: 24, left: 44 };

interface HoverState {
  x: number;
  y: number;
  t: number;
  ok: boolean;
  slow: boolean;
  ms: number | null;
}

function fmtPct(v: number): string {
  return (Math.round(v * 100) / 100).toString();
}

function fmtMs(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${Math.round(v)} ms`;
}

/** Smallest of 1/2/5·10^n that is ≥ v — keeps axis labels clean. */
function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.floor(Math.log10(v));
  const base = 10 ** exp;
  for (const m of [1, 2, 5, 10]) {
    if (m * base >= v) return m * base;
  }
  return 10 * base;
}

export default function ResponseTimePanel({
  monitorId,
  windows,
  thresholdMs = null,
}: {
  monitorId: string;
  windows: UptimeWindows;
  /** Optional slow-response threshold; drawn as a reference line on the chart. */
  thresholdMs?: number | null;
}) {
  const [range, setRange] = useState<Range>("24h");
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch(
        `/api/monitors/${monitorId}/checks?window=${range}&limit=1000`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error(String(res.status));
      setChecks((await res.json()) as Check[]);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [monitorId, range]);

  useEffect(() => {
    void load();
  }, [load]);

  const ok = useMemo(() => {
    const all = checks ?? [];
    return all
      .filter((c) => c.ok && c.responseTimeMs !== null)
      .map((c) => ({ t: new Date(c.checkedAt).getTime(), ms: c.responseTimeMs as number }));
  }, [checks]);

  const stats = useMemo(() => {
    if (ok.length === 0) return null;
    const ms = ok.map((p) => p.ms);
    const min = Math.min(...ms);
    const max = Math.max(...ms);
    const avg = ms.reduce((a, b) => a + b, 0) / ms.length;
    const total = checks?.length ?? 0;
    const uptime = total > 0 ? ((ok.length / total) * 100) : null;
    return { min, max, avg, uptime };
  }, [ok, checks]);

  return (
    <Card className="mb-4">
      <CardHeader className="flex flex-row items-center justify-between border-b border-border py-3">
        <CardTitle className="text-[13px] font-medium">Response time</CardTitle>
        <div className="flex items-center gap-1">
          <div className="flex items-center gap-1">
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={cn("chip cursor-pointer", r === range && "chip-active")}
                aria-pressed={r === range}
              >
                {r}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            title="Refresh"
            aria-label="Refresh response time data"
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-[var(--radius)] border border-border text-muted-foreground transition-colors hover:text-foreground"
          >
            <RefreshCw
              className={cn("size-3", loading && "animate-spin")}
              aria-hidden="true"
            />
          </button>
        </div>
      </CardHeader>
      <CardContent className="py-4">
        {/* uptime summary */}
        <div className="mb-5 flex flex-wrap items-center gap-x-9 gap-y-4">
          <Stat
            label={`uptime · ${range}`}
            value={stats?.uptime != null ? `${fmtPct(stats.uptime)}%` : "–"}
          />
          <Stat
            label="uptime · 24h"
            value={windows.h24 !== null ? `${fmtPct(windows.h24)}%` : "–"}
          />
          <Stat
            label="uptime · 7d"
            value={windows.d7 !== null ? `${fmtPct(windows.d7)}%` : "–"}
          />
          <Stat
            label="uptime · 30d"
            value={windows.d30 !== null ? `${fmtPct(windows.d30)}%` : "–"}
          />
          <Stat
            label="avg response"
            value={stats ? fmtMs(stats.avg) : "–"}
          />
          <span className="micro-label ml-auto hidden sm:block">
            {stats ? `min ${fmtMs(stats.min)} · max ${fmtMs(stats.max)}` : "no data"}
          </span>
        </div>

        {error ? (
          <div className="flex h-40 items-center justify-center gap-3 text-sm text-muted-foreground">
            Couldn&apos;t load checks.
            <button
              type="button"
              onClick={() => void load()}
              className="cursor-pointer underline underline-offset-4"
            >
              Retry
            </button>
          </div>
        ) : checks !== null && checks.length === 0 ? (
          <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
            No response-time data yet — waiting for the worker.
          </div>
        ) : (
          <ResponseTimeChart
            checks={checks ?? []}
            range={range}
            loading={loading && checks === null}
            thresholdMs={thresholdMs}
          />
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Hand-rolled SVG chart: area + line of ok checks, failure ticks at the
// baseline, hover with closest-point tooltip. No chart library.
// ---------------------------------------------------------------------------

function ResponseTimeChart({
  checks,
  range,
  loading,
  thresholdMs,
}: {
  checks: Check[];
  range: Range;
  loading: boolean;
  thresholdMs: number | null;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<HoverState | null>(null);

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

  // ascending by time; ok points drive the line, failures get baseline ticks
  const { okPts, allPts, fails, yMax, t0, t1 } = useMemo(() => {
    const sorted = [...checks].sort(
      (a, b) => new Date(a.checkedAt).getTime() - new Date(b.checkedAt).getTime(),
    );
    const oks = sorted
      .filter((c) => c.ok && c.responseTimeMs !== null)
      .map((c) => ({
        t: new Date(c.checkedAt).getTime(),
        ms: c.responseTimeMs as number,
        slow: Boolean(c.slow),
      }));
    const f = sorted
      .filter((c) => !c.ok)
      .map((c) => ({ t: new Date(c.checkedAt).getTime() }));
    const dataMax = oks.length > 0 ? Math.max(...oks.map((p) => p.ms)) : 100;
    const maxMs =
      thresholdMs != null && Number.isFinite(thresholdMs)
        ? Math.max(dataMax, thresholdMs)
        : dataMax;
    return {
      okPts: oks,
      allPts: sorted.map((c) => ({
        t: new Date(c.checkedAt).getTime(),
        ok: c.ok,
        slow: Boolean(c.slow),
        ms: c.responseTimeMs,
      })),
      fails: f,
      yMax: niceCeil(maxMs * 1.08),
      t0: sorted.length > 0 ? new Date(sorted[0]!.checkedAt).getTime() : 0,
      t1: sorted.length > 0 ? new Date(sorted[sorted.length - 1]!.checkedAt).getTime() : 1,
    };
  }, [checks, thresholdMs]);

  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = CHART_HEIGHT - PAD.top - PAD.bottom;
  const span = Math.max(1, t1 - t0);

  const x = useCallback(
    (t: number) => PAD.left + ((t - t0) / span) * plotW,
    [t0, span, plotW],
  );
  const y = useCallback(
    (ms: number) => PAD.top + plotH - (ms / yMax) * plotH,
    [yMax, plotH],
  );

  const onMouseMove = useCallback(
    (e: React.MouseEvent) => {
      const svg = svgRef.current;
      if (svg === null || allPts.length === 0) return;
      const rect = svg.getBoundingClientRect();
      const px = e.clientX - rect.left;
      // binary search for the closest check by x (ok points and failures)
      let lo = 0;
      let hi = allPts.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (x(allPts[mid]!.t) < px) lo = mid;
        else hi = mid;
      }
      const a = allPts[lo]!;
      const b = allPts[hi]!;
      const p = Math.abs(x(a.t) - px) <= Math.abs(x(b.t) - px) ? a : b;
      setHover({
        x: x(p.t),
        y: p.ok ? y(p.ms!) : PAD.top + plotH - 3,
        t: p.t,
        ok: p.ok,
        slow: p.slow,
        ms: p.ok ? p.ms : null,
      });
    },
    [allPts, x, y, plotH],
  );

  const linePath = useMemo(() => {
    if (okPts.length === 0) return "";
    if (okPts.length === 1) {
      const px = x(okPts[0]!.t);
      const py = y(okPts[0]!.ms);
      return `M${px} ${py}`;
    }
    return okPts
      .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)} ${y(p.ms).toFixed(1)}`)
      .join("");
  }, [okPts, x, y]);

  const areaPath = useMemo(() => {
    if (okPts.length < 2) return "";
    const first = okPts[0]!;
    const last = okPts[okPts.length - 1]!;
    return `${linePath}L${x(last.t).toFixed(1)} ${(PAD.top + plotH).toFixed(1)}L${x(first.t).toFixed(1)} ${(PAD.top + plotH).toFixed(1)}Z`;
  }, [linePath, okPts, x, plotH]);

  const yTicks = useMemo(() => {
    const steps = 4;
    return Array.from({ length: steps + 1 }, (_, i) => (yMax / steps) * (steps - i));
  }, [yMax]);

  const xTicks = useMemo(() => {
    if (t1 <= t0) return [];
    const steps = 3;
    return Array.from({ length: steps + 1 }, (_, i) => t0 + (span / steps) * i);
  }, [t0, t1, span]);

  const fmtTime = useCallback(
    (t: number) => {
      const d = new Date(t);
      const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      if (range === "7d") {
        return `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
      }
      return time;
    },
    [range],
  );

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
    <div ref={wrapRef} className={cn("relative w-full", loading && "opacity-50")}>
      <svg
        ref={svgRef}
        width={width}
        height={CHART_HEIGHT}
        role="img"
        aria-label={`Response time, last ${range}`}
        onMouseMove={onMouseMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="rt-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.14" />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* horizontal grid + y labels */}
        {yTicks.map((v) => (
          <g key={v}>
            <line
              x1={PAD.left}
              x2={PAD.left + plotW}
              y1={y(v)}
              y2={y(v)}
              stroke="var(--border)"
              strokeWidth="1"
            />
            <text
              x={PAD.left - 8}
              y={y(v) + 3}
              textAnchor="end"
              fontSize="10"
              fontFamily="var(--font-geist-mono), ui-monospace, monospace"
              fill="var(--muted-foreground)"
            >
              {Math.round(v)}
            </text>
          </g>
        ))}

        {/* area + line over ok checks (gaps at failures) */}
        {areaPath !== "" && <path d={areaPath} fill="url(#rt-area)" />}
        {linePath !== "" && (
          <path
            d={linePath}
            fill="none"
            stroke="var(--chart-1)"
            strokeWidth="1.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}

        {/* slow-response threshold reference line */}
        {thresholdMs != null && Number.isFinite(thresholdMs) && thresholdMs > 0 && (
          <g>
            <line
              x1={PAD.left}
              x2={PAD.left + plotW}
              y1={y(thresholdMs)}
              y2={y(thresholdMs)}
              stroke="var(--status-degraded)"
              strokeWidth="1"
              strokeDasharray="4 3"
            />
            <text
              x={PAD.left + plotW - 4}
              y={Math.max(PAD.top + 9, y(thresholdMs) - 4)}
              textAnchor="end"
              fontSize="9.5"
              fontFamily="var(--font-geist-mono), ui-monospace, monospace"
              fill="var(--status-degraded-text)"
            >
              {fmtMs(thresholdMs)}
            </text>
          </g>
        )}

        {/* slow successful checks: amber dots so latency spikes stand out */}
        {okPts
          .filter((p) => p.slow)
          .map((p) => (
            <circle
              key={`slow-${p.t}`}
              cx={x(p.t)}
              cy={y(p.ms)}
              r="2.5"
              fill="var(--status-degraded)"
            />
          ))}

        {/* failures as ticks on the baseline */}
        {fails.map((f) => (
          <rect
            key={f.t}
            x={x(f.t) - 1}
            y={PAD.top + plotH - 7}
            width="2"
            height="7"
            rx="1"
            fill="var(--status-down)"
          />
        ))}

        {/* x labels */}
        {xTicks.map((t) => (
          <text
            key={t}
            x={x(t)}
            y={CHART_HEIGHT - 6}
            textAnchor="middle"
            fontSize="10"
            fontFamily="var(--font-geist-mono), ui-monospace, monospace"
            fill="var(--muted-foreground)"
          >
            {fmtTime(t)}
          </text>
        ))}

        {/* hover guide + dot */}
        {hover !== null && (
          <g>
            <line
              x1={hover.x}
              x2={hover.x}
              y1={PAD.top}
              y2={PAD.top + plotH}
              stroke="var(--muted-foreground)"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
            <circle
              cx={hover.x}
              cy={hover.y}
              r="3.5"
              fill="var(--card)"
              stroke={
                !hover.ok
                  ? "var(--status-down)"
                  : hover.slow
                    ? "var(--status-degraded)"
                    : "var(--chart-1)"
              }
              strokeWidth="2"
            />
          </g>
        )}
      </svg>

      {/* tooltip */}
      {hover !== null && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border border-border bg-popover px-2.5 py-2 text-[12px] shadow-sm"
          style={{
            left: Math.min(Math.max(hover.x - 60, 4), Math.max(4, width - 148)),
            top: Math.max(0, hover.y - 62),
            minWidth: 140,
          }}
        >
          <div className="font-mono text-[11px] text-muted-foreground">
            {new Date(hover.t).toLocaleString([], {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </div>
          <div
            className={cn(
              "mt-0.5 font-mono text-[12.5px] font-medium",
              !hover.ok
                ? "text-down-text"
                : hover.slow
                  ? "text-degraded-text"
                  : "text-up-text",
            )}
          >
            {hover.ok
              ? `${hover.slow ? "SLOW" : "OK"} · ${fmtMs(hover.ms ?? 0)}`
              : "FAIL"}
          </div>
        </div>
      )}
    </div>
  );
}
