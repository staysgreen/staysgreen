import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  apiFetch,
  type NotificationChannel,
  type NotificationDeliveriesPage,
} from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { getSessionToken } from "@/lib/session";
import NotificationDeliveries from "@/components/notification-deliveries";
import NewChannelButton from "./new-channel-button";
import { ChannelActions } from "./channel-dialog";
import { isRedactedSecret } from "./channel-utils";
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";

export const metadata: Metadata = {
  title: "Notification channels",
};

export const dynamic = "force-dynamic";

const TYPE_LABELS: Record<NotificationChannel["type"], string> = {
  slack: "Slack",
  telegram: "Telegram",
  email: "E-mail",
  webhook: "Webhook",
  discord: "Discord",
  ntfy: "ntfy",
  gotify: "Gotify",
  teams: "Microsoft Teams",
  pagerduty: "PagerDuty",
};

/** Short, non-secret config summary shown in the type cell. */
function configSummary(channel: NotificationChannel): string {
  if (channel.type === "slack") {
    return isRedactedSecret(channel.slackWebhookUrl)
      ? "Webhook (hidden)"
      : (channel.slackWebhookUrl ?? "–");
  }
  if (channel.type === "telegram") return `chat ${channel.telegramChatId ?? "–"}`;
  if (channel.type === "webhook") {
    const base = isRedactedSecret(channel.webhookUrl)
      ? "URL (hidden)"
      : (channel.webhookUrl ?? "–");
    return channel.webhookSecret ? `${base} · signed` : base;
  }
  if (channel.type === "discord") {
    return isRedactedSecret(channel.discordWebhookUrl)
      ? "Webhook (hidden)"
      : (channel.discordWebhookUrl ?? "–");
  }
  if (channel.type === "ntfy") {
    const server = (channel.ntfyServerUrl ?? "–").replace(/^https?:\/\//, "").replace(/\/+$/, "");
    const base = `${server}/${channel.ntfyTopic ?? "–"}`;
    return channel.ntfyToken ? `${base} · token` : base;
  }
  if (channel.type === "gotify") {
    const base = (channel.gotifyServerUrl ?? "–").replace(/^https?:\/\//, "").replace(/\/+$/, "");
    return channel.gotifyAppToken ? `${base} · token` : base;
  }
  if (channel.type === "teams") {
    return channel.teamsWebhookUrl ? "Webhook (hidden)" : "–";
  }
  if (channel.type === "pagerduty") {
    return channel.pagerdutyRoutingKey ? "Routing key hidden" : "–";
  }
  return channel.emailTo ?? "–";
}

/** Human label for the per-channel notify_on preference. */
const NOTIFY_ON_LABELS: Record<NotificationChannel["notifyOn"], string> = {
  all: "All events",
  down_only: "Down only",
  recovery_only: "Recovery only",
};

export default async function NotificationChannelsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const token = await getSessionToken();
  if (!token) redirect("/login");
  const sp = searchParams ? await searchParams : {};
  // Onboarding deep link: /settings/channels?new=1 opens the create dialog.
  const autoOpen = sp.new === "1";

  const [{ workspace }, res, deliveriesRes] = await Promise.all([
    getActiveWorkspace(),
    apiFetch("/v1/notification-channels"),
    apiFetch("/v1/notification-deliveries?limit=8"),
  ]);
  if (res.status === 401 || deliveriesRes.status === 401) redirect("/login");
  const channels = res.ok ? ((await res.json()) as NotificationChannel[]) : [];
  const deliveriesPage = deliveriesRes.ok
    ? ((await deliveriesRes.json()) as NotificationDeliveriesPage)
    : null;
  const canRetry = workspace ? workspace.role !== "viewer" : false;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[18px] font-semibold">Notification channels</h2>
          <p className="mt-2 text-[13px] text-muted-foreground">
            {channels.length} channel{channels.length === 1 ? "" : "s"} · shared
            destinations you attach to monitors. Sent when an incident opens and
            when it resolves.
          </p>
        </div>
        <NewChannelButton initialOpen={autoOpen} />
      </div>

      {channels.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">No notification channels yet.</p>
            <p className="max-w-sm text-[13px] text-muted-foreground">
              Create a destination here — Slack, Telegram, e-mail, webhook,
              Discord, ntfy, Gotify, Microsoft Teams or PagerDuty — then select
              it on any monitor. Telegram requires TELEGRAM_BOT_TOKEN and e-mail
              requires SMTP on the server.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile/tablet: stacked cards */}
          <div className="space-y-2 lg:hidden">
            {channels.map((channel) => (
              <div
                key={channel.id}
                className="rounded-lg border border-border bg-card px-3 py-3"
              >
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">{TYPE_LABELS[channel.type]}</Badge>
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium">
                    {channel.name}
                  </span>
                </div>
                <p className="mt-1.5 truncate font-mono text-[12px] text-muted-foreground">
                  {configSummary(channel)}
                </p>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {NOTIFY_ON_LABELS[channel.notifyOn] ?? NOTIFY_ON_LABELS.all} ·{" "}
                  {channel.monitorCount ?? 0} monitor
                  {(channel.monitorCount ?? 0) === 1 ? "" : "s"} ·{" "}
                  <Link
                    href={`/settings/deliveries?channelId=${channel.id}`}
                    className="underline-offset-4 hover:text-foreground hover:underline"
                  >
                    History
                  </Link>
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <ChannelActions channel={channel} />
                </div>
              </div>
            ))}
          </div>

          <Card className="hidden py-0 lg:block">
          <Table aria-label="Notification channels">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[120px] pl-4">Type</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Config</TableHead>
                <TableHead className="hidden lg:table-cell">Monitors</TableHead>
                <TableHead className="w-[210px] pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {channels.map((channel) => (
                <TableRow key={channel.id}>
                  <TableCell className="py-2.5 pl-4">
                    <Badge variant="secondary">{TYPE_LABELS[channel.type]}</Badge>
                  </TableCell>
                  <TableCell className="max-w-[150px] py-2.5 whitespace-normal">
                    <span
                      className="block break-words text-[13px] leading-tight font-medium"
                      title={channel.name}
                    >
                      {channel.name}
                    </span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {NOTIFY_ON_LABELS[channel.notifyOn] ?? NOTIFY_ON_LABELS.all} ·{" "}
                      <Link
                        href={`/settings/deliveries?channelId=${channel.id}`}
                        className="underline-offset-4 hover:text-foreground hover:underline"
                      >
                        Delivery history
                      </Link>
                    </span>
                  </TableCell>
                  <TableCell
                    className="max-w-[150px] truncate py-2.5 font-mono text-[12.5px] text-muted-foreground"
                    title={configSummary(channel)}
                  >
                    {configSummary(channel)}
                  </TableCell>
                  <TableCell className="hidden py-2.5 text-[13px] text-muted-foreground lg:table-cell">
                    {channel.monitorCount ?? 0}
                  </TableCell>
                  <TableCell className="py-2.5 pr-4 text-right">
                    <ChannelActions channel={channel} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </Card>
        </>
      )}

      <Card className="mt-6 py-0">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border py-3">
          <div>
            <CardTitle className="text-[13px] font-medium">Recent deliveries</CardTitle>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
              Latest notification attempts across all channels.
            </p>
          </div>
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
            canRetry={canRetry}
            compact
            limit={8}
            viewAllHref="/settings/deliveries"
          />
        </CardContent>
      </Card>
    </div>
  );
}
