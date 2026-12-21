import { CircleCheck, ExternalLink, TriangleAlert } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  MicroLabel,
  cn,
} from "@staysgreen/ui";
import {
  formatAge,
  formatAgeBetween,
  formatUptime,
  formatUtc,
  type SystemHealthResponse,
  type SystemHealthStatus,
  type WorkerHealthView,
} from "@/lib/system-health";
import { HealthRefreshButton } from "./refresh-button";

const STATUS_META: Record<
  SystemHealthStatus,
  {
    label: string;
    title: string;
    description: string;
    pill: string;
    dot: string;
    icon: string;
  }
> = {
  healthy: {
    label: "Healthy",
    title: "All systems operational",
    description:
      "Workers are reporting heartbeats within the threshold and the database is reachable.",
    pill: "border-up/25 bg-up/10 text-up-text",
    dot: "bg-up",
    icon: "border-up/25 bg-up/10 text-up-text",
  },
  stale: {
    label: "Stale",
    title: "Monitoring worker is stale",
    description:
      "No fresh worker heartbeat within the threshold. Monitor checks are not running and outages will not be detected.",
    pill: "border-down/25 bg-down/10 text-down-text",
    dot: "bg-down",
    icon: "border-down/25 bg-down/10 text-down-text",
  },
  error: {
    label: "Database error",
    title: "Database check failed",
    description:
      "The API could not query PostgreSQL. Monitor status and check history cannot be updated until the database is reachable.",
    pill: "border-down/25 bg-down/10 text-down-text",
    dot: "bg-down",
    icon: "border-down/25 bg-down/10 text-down-text",
  },
};

function StatusPill({
  status,
  className,
}: {
  status: "healthy" | "stale" | "error";
  className?: string;
}) {
  const meta =
    status === "healthy"
      ? STATUS_META.healthy
      : status === "stale"
        ? STATUS_META.stale
        : STATUS_META.error;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium",
        meta.pill,
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", meta.dot)} />
      {status === "error" ? "Error" : meta.label}
    </span>
  );
}

function SummaryStat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "bad";
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <MicroLabel>{label}</MicroLabel>
      <span
        className={cn(
          "font-mono text-[17px] font-medium leading-none tracking-tight",
          tone === "bad" ? "text-down-text" : undefined,
        )}
      >
        {value}
      </span>
      {hint ? (
        <span className="break-words font-mono text-[11px] text-muted-foreground">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function WorkerCard({ worker }: { worker: WorkerHealthView }) {
  const healthy = worker.status === "healthy";
  return (
    <Card
      size="sm"
      data-testid="worker-card"
      data-worker-status={worker.status}
      className="min-w-0"
    >
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p
              className="truncate font-mono text-[13px] font-medium"
              title={worker.id}
            >
              {worker.id}
            </p>
            <p className="mt-1 truncate text-[12px] text-muted-foreground">
              {worker.version ? `v${worker.version}` : "version unknown"}
              {worker.region ? ` · ${worker.region}` : ""}
            </p>
          </div>
          <StatusPill status={healthy ? "healthy" : "stale"} />
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[12px]">
          <div className="min-w-0">
            <dt>
              <MicroLabel>Last seen</MicroLabel>
            </dt>
            <dd className="mt-1 font-medium text-foreground">
              {formatAge(worker.ageSeconds)}
            </dd>
            <dd className="mt-0.5 break-words font-mono text-[11px] text-muted-foreground">
              {formatUtc(worker.lastSeenAt)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt>
              <MicroLabel>Started</MicroLabel>
            </dt>
            <dd className="mt-1 font-medium text-foreground">
              {formatUptime(worker.uptimeSeconds)} ago
            </dd>
            <dd className="mt-0.5 break-words font-mono text-[11px] text-muted-foreground">
              {formatUtc(worker.startedAt)}
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

export function SystemHealthView({ health }: { health: SystemHealthResponse }) {
  const meta = STATUS_META[health.status];
  const Icon = health.status === "healthy" ? CircleCheck : TriangleAlert;
  const dbOk = health.database.status === "ok";

  return (
    <div className="space-y-4" data-testid="system-health">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-semibold">System health</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Worker liveness and database reachability. Checked{" "}
            <span className="font-mono text-[12px]">
              {formatUtc(health.checkedAt)}
            </span>
            .
          </p>
        </div>
        <HealthRefreshButton />
      </div>

      <Card data-testid="system-health-summary" data-status={health.status}>
        <CardContent className="space-y-4 pt-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <div
                className={cn(
                  "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border",
                  meta.icon,
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold leading-tight">
                  {meta.title}
                </p>
                <p className="mt-1 max-w-xl text-[12.5px] leading-relaxed text-muted-foreground">
                  {meta.description}
                  {health.status === "error" && health.workerStatus === "stale"
                    ? " Worker heartbeats are also stale."
                    : null}
                </p>
              </div>
            </div>
            <StatusPill status={health.status} />
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-t border-border pt-4 sm:grid-cols-4">
            <SummaryStat
              label="Last heartbeat"
              value={
                health.heartbeatAgeSeconds === null
                  ? "never"
                  : formatAge(health.heartbeatAgeSeconds)
              }
              hint={formatUtc(health.lastHeartbeatAt)}
              tone={
                health.heartbeatAgeSeconds === null ||
                health.workerStatus === "stale"
                  ? "bad"
                  : undefined
              }
            />
            <SummaryStat
              label="Stale threshold"
              value={`${health.staleThresholdSeconds}s`}
              hint="WORKER_STALE_SECONDS"
            />
            <SummaryStat
              label="Database ping"
              value={dbOk ? `${health.database.latencyMs} ms` : "Error"}
              hint={dbOk ? "PostgreSQL reachable" : "Ping failed"}
              tone={dbOk ? undefined : "bad"}
            />
            <SummaryStat
              label="Last check"
              value={formatAgeBetween(health.checkedAt, health.monitors.lastCheckAt)}
              hint={formatUtc(health.monitors.lastCheckAt)}
            />
          </dl>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border pt-3 text-[12.5px] text-muted-foreground">
            <span>
              <span className="font-medium text-foreground">
                {health.monitors.due}
              </span>{" "}
              due now
            </span>
            <span>
              <span
                className={cn(
                  "font-medium",
                  health.monitors.overdue > 0
                    ? "text-down-text"
                    : "text-foreground",
                )}
              >
                {health.monitors.overdue}
              </span>{" "}
              overdue
            </span>
            {health.alert ? (
              <span data-testid="system-alert-state">
                Self-monitoring:{" "}
                <span className="text-foreground">{health.alert.status}</span>{" "}
                since {formatUtc(health.alert.since)}
                {health.alert.lastNotifiedAt
                  ? ` · last notified ${formatUtc(health.alert.lastNotifiedAt)}`
                  : ""}
              </span>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="workers-heading" className="space-y-3">
        <div>
          <h3 id="workers-heading" className="text-[15px] font-semibold">
            Workers
          </h3>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            {health.workerCount === 0
              ? "No worker has reported a heartbeat yet."
              : `${health.healthyWorkerCount} of ${health.workerCount} worker${
                  health.workerCount === 1 ? "" : "s"
                } fresh within ${health.staleThresholdSeconds}s.`}
          </p>
        </div>

        {health.workers.length === 0 ? (
          <Card>
            <CardContent
              className="flex flex-col items-center gap-2 py-12 text-center"
              data-testid="workers-empty"
            >
              <p className="text-sm font-medium">No worker heartbeats yet</p>
              <p className="max-w-md text-[12.5px] leading-relaxed text-muted-foreground">
                Start the monitor worker and make sure it can reach PostgreSQL.
                A heartbeat is written immediately on startup and then on every
                scheduler loop.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {health.workers.map((worker) => (
              <WorkerCard key={worker.id} worker={worker} />
            ))}
          </div>
        )}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Worker not reporting?</CardTitle>
          <CardDescription>
            Common checks when the worker is stale or missing.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-[13px] leading-relaxed text-muted-foreground">
          <ol className="list-decimal space-y-3 pl-4 marker:text-muted-foreground">
            <li>
              <span className="text-foreground">
                Make sure the monitor container is running.
              </span>
              <code className="mt-1.5 block overflow-x-auto rounded-md border border-border bg-muted/50 px-2.5 py-1.5 font-mono text-[11.5px] text-foreground">
                docker compose -f docker-compose.prod.yml ps monitor
              </code>
            </li>
            <li>
              <span className="text-foreground">
                Read the worker logs for database or scheduler errors.
              </span>
              <code className="mt-1.5 block overflow-x-auto rounded-md border border-border bg-muted/50 px-2.5 py-1.5 font-mono text-[11.5px] text-foreground">
                docker compose -f docker-compose.prod.yml logs --tail=100 monitor
              </code>
            </li>
            <li>
              <span className="text-foreground">
                Restart the worker once the cause is fixed.
              </span>
              <code className="mt-1.5 block overflow-x-auto rounded-md border border-border bg-muted/50 px-2.5 py-1.5 font-mono text-[11.5px] text-foreground">
                docker compose -f docker-compose.prod.yml restart monitor
              </code>
            </li>
          </ol>
          <p>
            Workspace owners and admins are notified in-app and by e-mail (when
            SMTP is configured) once when the worker becomes stale and once
            when it recovers.
          </p>
          <p>
            <a
              href="https://github.com/staysgreen/staysgreen/blob/main/docs/self-hosting.md#15-worker-health--self-monitoring"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-sm font-medium text-foreground underline underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              Worker health &amp; self-monitoring guide
              <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
            </a>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
