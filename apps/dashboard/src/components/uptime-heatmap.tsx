"use client";

import { useMemo, useRef, useState } from "react";
import type { DailyUptimeBucket, UptimeAnalytics } from "@/lib/api";
import {
  Stat,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
} from "@staysgreen/ui";

function dayColor(uptime: number | null): string {
  if (uptime === null) return "bg-bar-none";
  if (uptime >= 100) return "bg-bar-ok";
  if (uptime >= 99) return "bg-bar-warn";
  if (uptime >= 95) return "bg-bar-bad";
  return "bg-bar-crit";
}

function dayLabel(d: DailyUptimeBucket): string {
  const date = d.date.slice(0, 10);
  if (d.total === 0 || d.uptime === null) return `${date}: no data`;
  return `${date}: ${d.uptime}% uptime, ${d.ok}/${d.total} checks`;
}

function dayTitle(d: DailyUptimeBucket): string {
  const date = d.date.slice(0, 10);
  if (d.total === 0 || d.uptime === null) return `${date} — no data`;
  return `${date} — ${d.uptime}% (${d.ok}/${d.total} checks)`;
}

export default function UptimeHeatmapCard({
  uptime,
  loading,
}: {
  uptime: UptimeAnalytics;
  loading: boolean;
}) {
  const { daily, daysWithData } = uptime;
  const [active, setActive] = useState<number | null>(null);
  const cellRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const latestWithData = useMemo(() => {
    for (let i = daily.length - 1; i >= 0; i--) {
      if (daily[i]!.total > 0) return i;
    }
    return daily.length > 0 ? daily.length - 1 : -1;
  }, [daily]);

  const tabbableIndex = active ?? latestWithData;
  const shown =
    active !== null && daily[active]
      ? daily[active]!
      : latestWithData >= 0
        ? daily[latestWithData]!
        : null;

  function focusCell(next: number) {
    if (daily.length === 0) return;
    const clamped = Math.max(0, Math.min(daily.length - 1, next));
    setActive(clamped);
    cellRefs.current[clamped]?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, i: number) {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      focusCell(i + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusCell(i - 1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      focusCell(i + 15);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusCell(i - 15);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusCell(0);
    } else if (e.key === "End") {
      e.preventDefault();
      focusCell(daily.length - 1);
    }
  }

  return (
    <Card className="mb-4" aria-busy={loading}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3">
        <CardTitle className="text-[13px] font-medium">
          90-day uptime
        </CardTitle>
        <span className="micro-label">UTC days</span>
      </CardHeader>
      <CardContent
        className={cn(
          "py-4 transition-opacity",
          loading && "opacity-60",
        )}
      >
        <div className="mb-4 flex flex-wrap items-center gap-x-9 gap-y-4">
          <Stat
            label="uptime · 90d"
            value={uptime.uptime !== null ? `${uptime.uptime}%` : "–"}
          />
          <Stat
            label="days with data"
            value={`${daysWithData}/${uptime.days}`}
          />
          <span className="micro-label ml-auto hidden sm:block">
            hourly rollups + today&apos;s checks
          </span>
        </div>

        {daily.length === 0 || daysWithData === 0 ? (
          <div className="flex h-28 items-center justify-center rounded-lg border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
            No uptime data in the last 90 days yet — waiting for the worker.
          </div>
        ) : (
          <>
            <div
              role="group"
              aria-label="90-day daily uptime heatmap. Use arrow keys to move between days."
              className="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1 sm:grid-cols-[repeat(30,minmax(0,1fr))] sm:gap-1.5"
            >
              {daily.map((d, i) => (
                <button
                  key={d.date}
                  ref={(el) => {
                    cellRefs.current[i] = el;
                  }}
                  type="button"
                  tabIndex={i === tabbableIndex ? 0 : -1}
                  aria-label={dayLabel(d)}
                  title={dayTitle(d)}
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => {
                    if (document.activeElement !== cellRefs.current[i]) {
                      setActive((cur) => (cur === i ? null : cur));
                    }
                  }}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive((cur) => (cur === i ? null : cur))}
                  onKeyDown={(e) => onKeyDown(e, i)}
                  className={cn(
                    "aspect-square w-full cursor-pointer rounded-[2px] outline-none transition-[transform,box-shadow] duration-150 hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
                    dayColor(d.uptime),
                    active === i && "relative z-10 scale-110 ring-2 ring-foreground/70 ring-offset-1 ring-offset-card",
                  )}
                />
              ))}
            </div>

            {/* hover/focus detail line */}
            <div
              className="mt-3 min-h-[1.25rem] text-[11.5px] text-muted-foreground"
              aria-live="polite"
              aria-atomic="true"
            >
              {shown && (
                <>
                  <span className="font-mono">{shown.date.slice(0, 10)}</span>
                  {" · "}
                  <span
                    className={cn(
                      "font-medium",
                      shown.uptime === null
                        ? "text-muted-foreground"
                        : shown.uptime >= 99
                          ? "text-foreground"
                          : "text-down-text",
                    )}
                  >
                    {shown.uptime !== null
                      ? `${shown.uptime}% uptime`
                      : "no data"}
                  </span>
                  {shown.total > 0
                    ? ` · ${shown.ok}/${shown.total} checks`
                    : ""}
                </>
              )}
            </div>
          </>
        )}

        {/* legend */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="size-2 rounded-[2px] bg-bar-ok" />
            100%
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="size-2 rounded-[2px] bg-bar-warn" />
            99%
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="size-2 rounded-[2px] bg-bar-bad" />
            95–98%
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="size-2 rounded-[2px] bg-bar-crit" />
            &lt; 95%
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="size-2 rounded-[2px] bg-bar-none" />
            no data
          </span>
          <span className="ml-auto whitespace-nowrap">90 days</span>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
          Daily uptime is computed from hourly rollups; the current UTC day
          uses raw checks. Missing days mean no checks were recorded (or
          rollups do not exist for that day).
        </p>
      </CardContent>
    </Card>
  );
}
