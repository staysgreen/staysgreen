import { redirect } from "next/navigation";
import { apiFetch, type NotificationChannel } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import NewChannelButton from "./new-channel-button";
import { ChannelActions } from "./channel-dialog";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export const dynamic = "force-dynamic";

const TYPE_LABELS: Record<NotificationChannel["type"], string> = {
  slack: "Slack",
  telegram: "Telegram",
  email: "E-mail",
  webhook: "Webhook",
  discord: "Discord",
};

/** Short, non-secret config summary shown in the type cell. */
function configSummary(channel: NotificationChannel): string {
  if (channel.type === "slack") return channel.slackWebhookUrl ?? "–";
  if (channel.type === "telegram") return `chat ${channel.telegramChatId ?? "–"}`;
  if (channel.type === "webhook") return channel.webhookUrl ?? "–";
  if (channel.type === "discord") return channel.discordWebhookUrl ?? "–";
  return channel.emailTo ?? "–";
}

/** Human label for the per-channel notify_on preference. */
const NOTIFY_ON_LABELS: Record<NotificationChannel["notifyOn"], string> = {
  all: "All events",
  down_only: "Down only",
  recovery_only: "Recovery only",
};

export default async function NotificationChannelsPage() {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const res = await apiFetch("/v1/notification-channels");
  if (res.status === 401) redirect("/login");
  const channels = (res.ok ? ((await res.json()) as NotificationChannel[]) : []);

  return (
    <div>
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[18px] font-semibold">Notification channels</h2>
          <p className="mt-2 text-[13px] text-muted-foreground">
            {channels.length} channel{channels.length === 1 ? "" : "s"} · shared
            destinations you attach to monitors. Sent when an incident opens and
            when it resolves.
          </p>
        </div>
        <NewChannelButton />
      </div>

      {channels.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">No notification channels yet.</p>
            <p className="max-w-sm text-[13px] text-muted-foreground">
              Create a Slack, Telegram or e-mail destination here, then select it
              on any monitor. The bot token (Telegram) and SMTP (e-mail) are
              configured on the server.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile: stacked cards */}
          <div className="space-y-2 sm:hidden">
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
                  {(channel.monitorCount ?? 0) === 1 ? "" : "s"}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <ChannelActions channel={channel} />
                </div>
              </div>
            ))}
          </div>

          <Card className="hidden py-0 sm:block">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[130px] pl-4">Type</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Config</TableHead>
                <TableHead className="hidden sm:table-cell">Monitors</TableHead>
                <TableHead className="w-[140px] pr-4 text-right sm:w-[260px]">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {channels.map((channel) => (
                <TableRow key={channel.id}>
                  <TableCell className="py-2.5 pl-4">
                    <Badge variant="secondary">{TYPE_LABELS[channel.type]}</Badge>
                    <span className="ml-2 hidden text-[11px] text-muted-foreground sm:inline">
                      {NOTIFY_ON_LABELS[channel.notifyOn] ?? NOTIFY_ON_LABELS.all}
                    </span>
                  </TableCell>
                  <TableCell className="py-2.5 font-medium">{channel.name}</TableCell>
                  <TableCell className="max-w-[150px] truncate py-2.5 font-mono text-[12.5px] text-muted-foreground sm:max-w-[280px]">
                    {configSummary(channel)}
                  </TableCell>
                  <TableCell className="hidden py-2.5 text-[13px] text-muted-foreground sm:table-cell">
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
    </div>
  );
}
