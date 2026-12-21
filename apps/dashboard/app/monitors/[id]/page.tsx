import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  apiFetch,
  type Check,
  type Incident,
  type Monitor,
  type MonitorAnalytics as MonitorAnalyticsData,
  type MonitorRegionsResponse,
  type MonitorUptime,
  type NotificationChannel,
  type NotificationDeliveriesPage,
  type UptimeBucket,
  type UptimeWindows,
} from "@/lib/api";
import MonitorActions from "@/components/monitor-actions";
import IncidentsTable from "@/components/incidents-table";
import NotificationDeliveries from "@/components/notification-deliveries";
import { SslBadge } from "@/components/ssl-badge";
import PushMonitorPanel from "@/components/push-monitor-panel";
import RegionalStatusPanel from "@/components/regional-status-panel";
import MonitorAnalytics from "@/components/monitor-analytics";
import { SnoozeBanner } from "@/components/snooze-control";
import { describeReminderPolicy } from "@/lib/alert-policy";
import { monitorTargetLabel, monitorTypeLabel } from "@/lib/monitor-form";
import { shouldShowRegionalPanel } from "@/lib/regions";
import {
  StatusBadge,
  MicroLabel,
  Stat,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";
import { MonitorDetailSkeleton } from "@/components/skeletons";
import ThresholdEditor from "@/components/threshold-editor";
import { API_URL } from "@/lib/api";
import {
  effectiveMaxRunSeconds,
  formatRunDuration,
  isPushRunning,
  nextRunSummary,
  pushEventUrls,
} from "@staysgreen/schedule";

export const metadata: Metadata = {
  title: "Monitor details",
};

export const dynamic = "force-dynamic";

const WINDOWS = ["24h", "7d", "30d"] as const;
type WindowKey = (typeof WINDOWS)[number];

function bucketSummary(buckets: UptimeBucket[], window: WindowKey): string {
  const noData = buckets.filter((b) => b.uptime === null).length;
  const measured = buckets.filter((b): b is UptimeBucket & { uptime: number } => b.uptime !== null);
  if (measured.length === 0) return "no data recorded yet";
  const lowest = Math.min(...measured.map((b) => b.uptime));
  const lowestLabel = window === "24h" ? "hour" : "day";
  const noDataText = noData > 0 ? `, ${noData} ${lowestLabel}${noData === 1 ? "" : "s"} without data` : "";
  return `${measured.length} ${lowestLabel}${measured.length === 1 ? "" : "s"} with data, lowest ${lowest}%${noDataText}`;
}

function parseWindow(raw: string | undefined): WindowKey {
  return raw === "7d" || raw === "30d" ? raw : "24h";
}

function bucketLabel(start: string, window: WindowKey): string {
  return window === "24h"
    ? `${start.slice(0, 13).replace("T", " ")}:00`
    : start.slice(0, 10);
}

function bucketTitle(b: UptimeBucket, window: WindowKey): string {
  const when = bucketLabel(b.start, window);
  return b.uptime === null
    ? `${when} — no data`
    : `${when} — ${b.uptime}% (${b.total} checks)`;
}

function barColor(b: UptimeBucket): string {
  if (b.uptime === null) return "bg-bar-none";
  if (b.uptime >= 100) return "bg-bar-ok";
  if (b.uptime >= 99) return "bg-bar-warn";
  if (b.uptime >= 95) return "bg-bar-bad";
  return "bg-bar-crit";
}

function chipText(value: number | null): string {
  return value === null ? "–" : `${value}%`;
}

function windowValue(windows: UptimeWindows, window: WindowKey): number | null {
  if (window === "24h") return windows.h24;
  if (window === "7d") return windows.d7;
  return windows.d30;
}

/** Coarse "X ago" for the last received heartbeat (server-rendered). */
function agoLabel(iso: string | null): string | null {
  if (!iso) return null;
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

export default function MonitorDetailPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  return (
    <Suspense fallback={<MonitorDetailSkeleton />}>
      <MonitorDetailContent {...props} />
    </Suspense>
  );
}

async function MonitorDetailContent({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const window = parseWindow(
    typeof sp.window === "string" ? sp.window : undefined,
  );

  const [monitorRes, checksRes, incidentsRes, uptimeRes, channelsRes, deliveriesRes, meRes, regionsRes, analyticsRes] = await Promise.all([
    apiFetch(`/v1/monitors/${id}`),
    apiFetch(`/v1/monitors/${id}/checks?limit=60`),
    apiFetch(`/v1/monitors/${id}/incidents?limit=10`),
    apiFetch(`/v1/monitors/${id}/uptime?window=${window}`),
    apiFetch(`/v1/notification-channels`),
    apiFetch(`/v1/notification-deliveries?monitorId=${id}&limit=5`),
    apiFetch("/v1/auth/me"),
    apiFetch(`/v1/monitors/${id}/regions`),
    apiFetch(`/v1/monitors/${id}/analytics?range=24h`),
  ]);

  if (monitorRes.status === 401) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
        <p className="text-sm text-down-text">Session expired.</p>
        <Link href="/login" className="text-sm underline underline-offset-4">
          Log in →
        </Link>
      </div>
    );
  }
  if (monitorRes.status === 404) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
        <p className="text-sm text-muted-foreground">Monitor not found.</p>
        <Link href="/" className="text-sm underline underline-offset-4">
          ← Back
        </Link>
      </div>
    );
  }

  const monitor = (await monitorRes.json()) as Monitor;
  const checks = monitorRes.ok ? ((await checksRes.json()) as Check[]) : [];
  const incidents = incidentsRes.ok
    ? ((await incidentsRes.json()) as Incident[])
    : [];
  const uptime: MonitorUptime | null = uptimeRes.ok
    ? ((await uptimeRes.json()) as MonitorUptime)
    : null;
  const analytics: MonitorAnalyticsData | null = analyticsRes.ok
    ? ((await analyticsRes.json()) as MonitorAnalyticsData)
    : null;
  const windows: UptimeWindows = uptime?.windows ?? {
    h24: null,
    d7: null,
    d30: null,
  };
  const buckets: UptimeBucket[] = uptime?.buckets ?? [];
  const regions: MonitorRegionsResponse | null = regionsRes.ok
    ? ((await regionsRes.json()) as MonitorRegionsResponse)
    : null;

  // Channel names for the metadata line + escalation policy summary
  const channels = channelsRes.ok ? ((await channelsRes.json()) as NotificationChannel[]) : [];
  const channelNames = channels
    .filter((ch) => (monitor.notificationChannelIds ?? []).includes(ch.id))
    .map((ch) => ch.name);
  const deliveriesPage = deliveriesRes.ok
    ? ((await deliveriesRes.json()) as NotificationDeliveriesPage)
    : null;
  const me = meRes.ok ? ((await meRes.json()) as { role?: string }) : null;
  const canRetryDeliveries = Boolean(me?.role && me.role !== "viewer");
  const escalationChannelName = monitor.escalationChannelId
    ? channels.find((ch) => ch.id === monitor.escalationChannelId)?.name ?? null
    : null;

  const total = checks.length;
  const okCount = checks.filter((c) => c.ok).length;
  const uptimePct = total > 0 ? Math.round((okCount / total) * 100) : null;
  const last = checks[0];
  const showCheckRegions = checks.some((c) => Boolean(c.region));

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      <Breadcrumb className="mb-4">
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="/">Monitors</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{monitor.name}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      {/* Title row */}
      <div className="mb-1 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-[22px] font-semibold leading-none">
            {monitor.name}
          </h1>
          {monitor.isInMaintenance ? (
            <StatusBadge status="maintenance" />
          ) : (
            <StatusBadge status={monitor.status} />
          )}
          {monitor.type === "ssl" && (
            <SslBadge
              sslExpiresAt={monitor.sslExpiresAt}
              reminderDays={monitor.expiryReminderDays}
            />
          )}
          {monitor.type === "whois" && (
            <SslBadge
              sslExpiresAt={monitor.domainExpiresAt}
              reminderDays={monitor.expiryReminderDays}
              subject="domain"
            />
          )}
        </div>
        <MonitorActions monitor={monitor} monitorName={monitor.name} />
      </div>
      <p className="mb-8 break-words font-mono text-[12.5px] text-muted-foreground">
        <span className="font-sans">
          {monitor.type === "push"
            ? "Heartbeat (target reports in)"
            : monitor.type === "tcp"
              ? "TCP"
              : monitor.type === "grpc"
                ? "gRPC health"
                : monitor.type === "websocket"
                  ? "WebSocket"
                  : monitor.type === "whois"
                    ? "WHOIS domain expiry"
                    : monitor.type === "smtp"
                      ? "SMTP handshake"
                      : monitorTypeLabel(monitor.type)}
        </span>{" "}
        ·{" "}
        {monitor.type === "push" ? "push" : monitorTargetLabel(monitor)}{" "}
        {monitor.type === "push" && monitor.cronExpression ? (
          <>
            · schedule <code className="font-mono">{monitor.cronExpression}</code> (
            {monitor.cronTimezone ?? "UTC"})
          </>
        ) : (
          <>· every {monitor.intervalSeconds}s</>
        )}
        {monitor.type !== "push" ? ` · timeout ${monitor.timeoutSeconds}s` : ""}
        · down after {monitor.failureThreshold} consecutive failure{monitor.failureThreshold === 1 ? "" : "s"}
        {monitor.type !== "push" && monitor.minFailedRegions > 1
          ? ` · needs ≥${monitor.minFailedRegions} failing regions`
          : ""}
        {monitor.responseTimeThresholdMs != null
          ? ` · degraded above ${monitor.responseTimeThresholdMs} ms for ${monitor.responseTimeThresholdConsecutive} slow check${monitor.responseTimeThresholdConsecutive === 1 ? "" : "s"}`
          : ""}
        {monitor.type === "push"
          ? ` · grace ${monitor.graceSeconds ?? monitor.intervalSeconds}s${monitor.graceSeconds == null ? " (default)" : ""}`
          : ""}
        {monitor.slackWebhookUrl ? " · slack linked" : ""}
        {monitor.telegramChatId ? " · telegram linked" : ""}
        {channelNames.length > 0 ? ` · ${channelNames.join(", ")}` : ""}
        {monitor.keyword
          ? ` · keyword ${
              monitor.invertKeyword ? "¬" : ""
            }"${monitor.keyword}" (case sensitive)`
          : ""}
        {monitor.type === "dns" && monitor.dnsRecordType
          ? ` · ${monitor.dnsRecordType} record${monitor.dnsExpectedValue ? ` · expected "${monitor.dnsExpectedValue}"` : ""}`
          : ""}
        {monitor.type === "grpc"
          ? ` · ${monitor.grpcTls ? "TLS" : "plaintext h2c"}${
              monitor.grpcService ? ` · service ${monitor.grpcService}` : " · overall health"
            }${monitor.grpcTls && monitor.ignoreTlsErrors ? " · ignore TLS errors" : ""}`
          : ""}
        {monitor.type === "websocket" &&
        monitor.httpHeaders &&
        Object.keys(monitor.httpHeaders).length > 0
          ? ` · ${Object.keys(monitor.httpHeaders).length} header${Object.keys(monitor.httpHeaders).length === 1 ? "" : "s"}`
          : ""}
        {monitor.type === "websocket" && monitor.ignoreTlsErrors
          ? " · ignore TLS errors"
          : ""}
        {monitor.type === "whois"
          ? ` · ${monitor.whoisServer ? `server ${monitor.whoisServer}` : "server via IANA"} · reminder ${
              monitor.expiryReminderDays != null ? `within ${monitor.expiryReminderDays}d` : "off"
            }`
          : ""}
        {monitor.type === "smtp"
          ? ` · ${monitor.smtpStartTls ? "STARTTLS" : "EHLO only"}${
              monitor.smtpStartTls && monitor.ignoreTlsErrors ? " · ignore TLS errors" : ""
            }`
          : ""}
        {monitor.type === "http" && monitor.httpMethod && monitor.httpMethod !== "GET"
          ? ` · ${monitor.httpMethod}`
          : ""}
        {monitor.type === "http" && monitor.httpHeaders && Object.keys(monitor.httpHeaders).length > 0
          ? ` · ${Object.keys(monitor.httpHeaders).length} header${Object.keys(monitor.httpHeaders).length === 1 ? "" : "s"}`
          : ""}
        {monitor.type === "http" && monitor.httpBody ? " · custom body" : ""}
        {monitor.type === "http" && monitor.httpExpectedStatus
          ? ` · expect ${monitor.httpExpectedStatus}`
          : ""}
        {monitor.type === "http" && monitor.httpAssertions && monitor.httpAssertions.length > 0
          ? ` · ${monitor.httpAssertions.length} response assertion${monitor.httpAssertions.length === 1 ? "" : "s"}`
          : ""}
      </p>

      {/* Active snooze: countdown + unsnooze (expired snoozes hide automatically) */}
      <SnoozeBanner monitor={monitor} />

      {/* Push (heartbeat) monitors: URLs + running state + schedule summary */}
      {monitor.type === "push" && monitor.pushToken && (() => {
        const pushUrl = `${API_URL}/v1/push/${monitor.pushToken}`;
        const urls = pushEventUrls(pushUrl);
        const schedule = monitor.cronExpression
          ? nextRunSummary(monitor.cronExpression, monitor.cronTimezone ?? "UTC", new Date())
          : null;
        return (
          <PushMonitorPanel
            monitorId={monitor.id}
            pushUrl={pushUrl}
            startUrl={urls.start}
            finishUrl={urls.finish}
            lastReceived={agoLabel(monitor.lastPushedAt)}
            running={isPushRunning(monitor)}
            lastStarted={agoLabel(monitor.lastStartedAt)}
            lastFinished={agoLabel(monitor.lastFinishedAt)}
            lastDuration={formatRunDuration(monitor.lastDurationMs)}
            scheduleLabel={
              monitor.cronExpression
                ? `Cron ${monitor.cronExpression} · ${monitor.cronTimezone ?? "UTC"}`
                : null
            }
            nextRunLabel={schedule?.label ?? null}
            maxRunLabel={`${effectiveMaxRunSeconds(monitor)}s`}
          />
        );
      })()}

      {/* Stat row */}
      <div className="mb-6 grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-border bg-card px-4 py-3.5 sm:flex sm:flex-wrap sm:items-center sm:gap-x-10">
        <Stat
          label={`last ${total} checks`}
          value={uptimePct !== null ? `${uptimePct}%` : "–"}
        />
        <Stat
          label="last check"
          value={
            last ? new Date(last.checkedAt).toLocaleTimeString() : "–"
          }
        />
        <Stat label="interval" value={`${monitor.intervalSeconds}s`} />
        {monitor.type !== "push" && (
          <Stat label="timeout" value={`${monitor.timeoutSeconds}s`} />
        )}
        {monitor.consecutiveFailures > 0 && (
          <Stat
            label={
              monitor.status === "down"
                ? `failed checks (threshold ${monitor.failureThreshold})`
                : `failures before down`
            }
            value={`${monitor.consecutiveFailures}/${monitor.failureThreshold}`}
            className={monitor.status === "down" ? undefined : "text-pending-text"}
          />
        )}
        {monitor.responseTimeThresholdMs != null && (monitor.consecutiveSlow ?? 0) > 0 && (
          <Stat
            label={
              monitor.status === "degraded"
                ? `slow checks (threshold ${monitor.responseTimeThresholdConsecutive})`
                : "slow checks before degraded"
            }
            value={`${monitor.consecutiveSlow}/${monitor.responseTimeThresholdConsecutive}`}
            className={
              monitor.status === "degraded" ? "text-degraded-text" : "text-amber-600 dark:text-amber-400"
            }
          />
        )}
        <div className="col-span-2 flex flex-col gap-1 sm:col-auto">
          <MicroLabel>Alert reminders</MicroLabel>
          <span className="text-[12.5px]" data-testid="reminder-policy-summary">
            {describeReminderPolicy(
              monitor.alertReminderMinutes,
              monitor.maxReminders,
              escalationChannelName,
            )}
          </span>
          <Link
            href={`/monitors/${monitor.id}/edit`}
            className="w-fit text-[11.5px] text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            Edit alert policy
          </Link>
        </div>
        <div className="col-span-2 flex flex-col gap-1 sm:col-auto sm:ml-auto">
          <MicroLabel>Retry / failure threshold</MicroLabel>
          <ThresholdEditor monitorId={monitor.id} value={monitor.failureThreshold} />
        </div>
      </div>

      {/* Regional probe status (shown once regions report, or when consensus is required) */}
      {shouldShowRegionalPanel(monitor.minFailedRegions, regions?.regions.length ?? 0) && (
        <RegionalStatusPanel data={regions} />
      )}

      {/* Uptime */}
      <Card className="mb-4">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3">
          <CardTitle as="h2" className="text-[13px] font-medium">Uptime</CardTitle>
          <div className="flex items-center gap-1">
            {WINDOWS.map((w) => (
              <Link
                key={w}
                href={`/monitors/${id}?window=${w}`}
                title={`Show ${w} bar strip`}
                aria-current={w === window ? "page" : undefined}
                className={`chip ${w === window ? "chip-active" : ""}`}
              >
                {w} <strong>{chipText(windowValue(windows, w))}</strong>
              </Link>
            ))}
          </div>
        </CardHeader>
        <CardContent className="py-4">
          {buckets.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No uptime data yet — waiting for the worker.
            </p>
          ) : (
            <>
              <div
                className="bar-strip"
                role="img"
                aria-label={`Uptime over ${window}: ${bucketSummary(buckets, window)}`}
              >
                {buckets.map((b) => (
                  <div
                    key={b.start}
                    className={`bar-cell ${barColor(b)}`}
                    title={bucketTitle(b, window)}
                  />
                ))}
              </div>
              {/* legend */}
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span aria-hidden="true" className="size-2 rounded-[2px] bg-bar-ok" />
                  100%
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span aria-hidden="true" className="size-2 rounded-[2px] bg-bar-warn" />
                  99–99.9%
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span aria-hidden="true" className="size-2 rounded-[2px] bg-bar-bad" />
                  95–99%
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span aria-hidden="true" className="size-2 rounded-[2px] bg-bar-crit" />
                  &lt; 95%
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span aria-hidden="true" className="size-2 rounded-[2px] bg-bar-none" />
                  no data
                </span>
                <span className="ml-auto whitespace-nowrap">{window} window</span>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Analytics: response-time trend, 90-day uptime heatmap, incident summary */}
      <MonitorAnalytics
        monitorId={monitor.id}
        initialData={analytics}
        initialError={!analyticsRes.ok}
        thresholdMs={monitor.responseTimeThresholdMs}
      />

      {/* Recent checks */}
      <Card className="mb-4 py-0">
        <CardHeader className="border-b border-border py-3">
          <CardTitle as="h2" className="text-[13px] font-medium">
            Recent checks
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {checks.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">
              No checks recorded yet — waiting for the worker.
            </p>
          ) : (
            <Table aria-label="Recent checks">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Time</TableHead>
                  {showCheckRegions && <TableHead className="hidden sm:table-cell">Region</TableHead>}
                  <TableHead>Result</TableHead>
                  <TableHead className="pr-4 text-right">Duration</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {checks.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="py-2 pl-4 font-mono text-[12.5px] text-muted-foreground">
                      {new Date(c.checkedAt).toLocaleTimeString()}
                    </TableCell>
                    {showCheckRegions && (
                      <TableCell className="hidden py-2 sm:table-cell">
                        {c.region ? (
                          <span className="inline-flex items-center rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                            {c.region}
                          </span>
                        ) : (
                          <span className="text-[12px] text-muted-foreground">–</span>
                        )}
                      </TableCell>
                    )}
                    <TableCell className="whitespace-normal break-words py-2">
                      {showCheckRegions && c.region && (
                        <span className="mr-2 inline-flex items-center rounded-md border border-border bg-muted px-1.5 py-0.5 align-middle font-mono text-[10.5px] text-muted-foreground sm:hidden">
                          {c.region}
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1.5 text-[12.5px] ${
                          !c.ok ? "text-down-text" : c.slow ? "text-degraded-text" : "text-up-text"
                        }`}
                        title={c.ok && c.slow ? "Reachable, but slower than the response-time threshold" : undefined}
                      >
                        <span
                          aria-hidden="true"
                          className={`size-1.5 rounded-full ${
                            !c.ok ? "bg-down" : c.slow ? "bg-degraded" : "bg-up"
                          }`}
                        />
                        {!c.ok ? "FAIL" : c.slow ? "SLOW" : "OK"}
                      </span>
                      {c.message && (
                        <span
                          className={`ml-2 text-[12px] ${
                            c.ok ? "text-pending-text" : "text-down-text"
                          }`}
                        >
                          {c.message}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="py-2 pr-4 text-right font-mono text-[12.5px] text-muted-foreground">
                      {c.responseTimeMs !== null ? `${c.responseTimeMs} ms` : "–"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Notification deliveries */}
      <Card className="mb-4 py-0">
        <CardHeader className="border-b border-border py-3">
          <CardTitle className="text-[13px] font-medium">Notification deliveries</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <NotificationDeliveries
            initialDeliveries={deliveriesPage?.deliveries ?? []}
            initialHasMore={deliveriesPage?.hasMore ?? false}
            initialError={
              deliveriesRes.ok
                ? null
                : `The API returned ${deliveriesRes.status} while loading deliveries.`
            }
            canRetry={canRetryDeliveries}
            compact
            limit={5}
            viewAllHref={`/settings/deliveries?monitorId=${monitor.id}`}
            emptyTitle="No notifications yet"
            emptyDescription="Incident notifications for this monitor will appear here after the next state change."
          />
        </CardContent>
      </Card>

      {/* Incidents */}
      <Card className="py-0">
        <CardHeader className="border-b border-border py-3">
          <CardTitle as="h2" className="text-[13px] font-medium">Incidents</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <IncidentsTable monitorId={monitor.id} incidents={incidents} />
        </CardContent>
      </Card>
    </div>
  );
}
