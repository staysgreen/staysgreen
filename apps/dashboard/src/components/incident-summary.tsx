import type { IncidentAnalytics } from "@/lib/api";
import {
  Stat,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
} from "@staysgreen/ui";

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "–";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

function utcTimestamp(iso: string): string {
  return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

export default function IncidentSummaryCard({
  incidents,
  loading,
}: {
  incidents: IncidentAnalytics;
  loading: boolean;
}) {
  const hasIncidents = incidents.count > 0;
  const current = incidents.current;

  return (
    <Card className="mb-4" aria-busy={loading}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3">
        <CardTitle className="text-[13px] font-medium">
          Incident summary
        </CardTitle>
        <span className="micro-label">last {incidents.range}</span>
      </CardHeader>
      <CardContent
        className={cn(
          "py-4 transition-opacity",
          loading && "opacity-60",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-9 gap-y-4">
          <Stat
            label={`incidents · ${incidents.range}`}
            value={String(incidents.count)}
          />
          <Stat
            label="current outage"
            value={current ? formatDuration(current.durationMs) : "None"}
            className={current ? "text-down-text" : undefined}
          />
          <Stat
            label="longest incident"
            value={
              incidents.longestMs !== null
                ? formatDuration(incidents.longestMs)
                : "–"
            }
          />
          <Stat
            label="MTTR"
            value={
              incidents.mttrMs !== null
                ? formatDuration(incidents.mttrMs)
                : "–"
            }
          />
          {incidents.ongoing > 0 && (
            <Stat label="ongoing" value={String(incidents.ongoing)} />
          )}
        </div>

        {!hasIncidents && !current && (
          <p className="mt-4 text-sm text-muted-foreground">
            No incidents recorded in the last {incidents.range}.
          </p>
        )}

        <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">
          Counts incidents that started in the last {incidents.range}; longest
          and MTTR use full incident durations (resolved incidents only for
          MTTR). Incident history is retained independently of raw check
          pruning.
          {current
            ? ` Current incident started ${utcTimestamp(current.startedAt)} and is still open.`
            : ""}
        </p>
      </CardContent>
    </Card>
  );
}
