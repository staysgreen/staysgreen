import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@staysgreen/ui";
import type { MonitorRegionsResponse } from "@/lib/api";
import {
  formatRegionLastCheck,
  formatRegionResponseTime,
  regionDetailLine,
  regionHealth,
  regionHealthDotClass,
  regionHealthLabel,
  regionHealthTextClass,
  regionsSummaryLabel,
  summarizeRegions,
} from "@/lib/regions";

function downRule(minFailedRegions: number): string {
  return minFailedRegions > 1
    ? `Down when ≥${minFailedRegions} regions fail`
    : "Down on any region failure";
}

/**
 * Monitor detail card showing the latest persisted probe state per region
 * (server component — `now` is injectable for deterministic rendered output).
 */
export default function RegionalStatusPanel({
  data,
  now = new Date(),
}: {
  data: MonitorRegionsResponse | null;
  now?: Date;
}) {
  if (!data) {
    return (
      <Card className="mb-4 py-0">
        <CardHeader className="border-b border-border py-3">
          <CardTitle className="text-[13px] font-medium">Regional probes</CardTitle>
        </CardHeader>
        <CardContent className="px-4 py-4">
          <p className="text-[13px] text-muted-foreground">
            Regional probe status is unavailable right now.
          </p>
        </CardContent>
      </Card>
    );
  }

  const summary = summarizeRegions(data.regions);
  const regionLabel = `${summary.total} region${summary.total === 1 ? "" : "s"}`;

  return (
    <Card className="mb-4 py-0" data-testid="regional-status-panel">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-border py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <CardTitle className="text-[13px] font-medium">Regional probes</CardTitle>
          <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            {regionLabel}
          </span>
          <span className="text-[11.5px] text-muted-foreground">
            {regionsSummaryLabel(summary)}
          </span>
        </div>
        <span className="text-[11.5px] text-muted-foreground">
          {downRule(data.minFailedRegions)} · fresh within {data.confirmationWindowSeconds}s
        </span>
      </CardHeader>
      <CardContent className="p-0">
        {data.regions.length === 0 ? (
          <p className="px-4 py-4 text-[13px] text-muted-foreground">
            No region has reported yet. Start workers with{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px]">
              PROBE_REGION
            </code>{" "}
            set
            {data.minFailedRegions > 1
              ? ` — at least ${data.minFailedRegions} distinct regions must fail within ${data.confirmationWindowSeconds}s before this monitor goes down.`
              : "."}
          </p>
        ) : (
          <>
            <div className="hidden items-center gap-4 border-b border-border px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:flex">
              <span className="flex-1">Region</span>
              <div className="flex shrink-0 items-center gap-4">
                <span className="w-20 text-right">Response</span>
                <span className="w-24 text-right">Last check</span>
              </div>
            </div>
            <ul className="divide-y divide-border">
              {data.regions.map((r) => {
                const health = regionHealth(r);
                const detail = regionDetailLine(r);
                const checkedTitle = r.lastCheckedAt
                  ? new Date(r.lastCheckedAt).toLocaleString()
                  : "Never checked";
                return (
                  <li
                    key={r.region}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3"
                    data-testid={`region-row-${r.region}`}
                  >
                    <div className="flex min-w-0 flex-1 basis-52 items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`mt-[5px] size-2 shrink-0 rounded-full ${regionHealthDotClass(health)}`}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono text-[12.5px] font-medium">
                            {r.region}
                          </span>
                          <span
                            className={`text-[11.5px] font-medium ${regionHealthTextClass(health)}`}
                          >
                            {regionHealthLabel(health)}
                          </span>
                        </div>
                        {detail && (
                          <p
                            className="mt-0.5 line-clamp-2 break-words text-[11.5px] text-muted-foreground"
                            title={detail}
                          >
                            {detail}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-4 font-mono text-[12px] text-muted-foreground">
                      <span className="w-20 text-right" title="Latest response time">
                        {formatRegionResponseTime(r.lastResponseTimeMs)}
                      </span>
                      <span className="w-24 text-right" title={checkedTitle}>
                        {formatRegionLastCheck(r.lastCheckedAt, now)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
