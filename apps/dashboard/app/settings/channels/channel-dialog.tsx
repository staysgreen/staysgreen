"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { NotificationChannel } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/confirm-action";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type ChannelType = NotificationChannel["type"];
type NotifyOn = NotificationChannel["notifyOn"];

const NOTIFY_ON_OPTIONS: Array<{ value: NotifyOn; label: string }> = [
  { value: "all", label: "All events (down + recovery)" },
  { value: "down_only", label: "Down only" },
  { value: "recovery_only", label: "Recovery only" },
];

export interface ChannelDialogProps {
  mode: "create" | "edit";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  channel?: NotificationChannel;
  /** Rendered inside the trigger button when mode === "create". */
  trigger?: React.ReactElement;
}

/**
 * Create/edit dialog for notification channels. The name is required and the
 * per-type config field changes with the selected type:
 * slack → incoming-webhook URL, telegram → numeric chat id, email → address.
 */
export default function ChannelDialog({ mode, open, onOpenChange, channel, trigger }: ChannelDialogProps) {
  const router = useRouter();
  const [name, setName] = useState(channel?.name ?? "");
  const [type, setType] = useState<ChannelType>(channel?.type ?? "slack");
  const [slackWebhookUrl, setSlackWebhookUrl] = useState(channel?.slackWebhookUrl ?? "");
  const [telegramChatId, setTelegramChatId] = useState(channel?.telegramChatId ?? "");
  const [emailTo, setEmailTo] = useState(channel?.emailTo ?? "");
  const [webhookUrl, setWebhookUrl] = useState(channel?.webhookUrl ?? "");
  const [webhookSecret, setWebhookSecret] = useState(channel?.webhookSecret ?? "");
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState(channel?.discordWebhookUrl ?? "");
  const [notifyOn, setNotifyOn] = useState<NotifyOn>(channel?.notifyOn ?? "all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function payload(): Record<string, unknown> {
    const perType =
      type === "slack"
        ? { slackWebhookUrl }
        : type === "telegram"
          ? { telegramChatId }
          : type === "email"
            ? { emailTo }
            : type === "webhook"
              ? {
                  webhookUrl,
                  ...(webhookSecret ? { webhookSecret } : {}),
                }
              : { discordWebhookUrl };
    if (mode === "edit") {
      // PATCH: only fields of the channel's (immutable) type + notify_on
      return { name, ...perType, notifyOn };
    }
    return { name, type, ...perType, notifyOn };
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(
      mode === "create" ? "/api/notification-channels" : `/api/notification-channels/${channel!.id}`,
      {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload()),
      },
    );
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setError(
        err.error === "forbidden"
          ? "You need member or higher to manage notification channels."
          : "Check the fields — the name is required and the config must match the channel type.",
      );
      setBusy(false);
      return;
    }
    toast.success(mode === "create" ? "Channel created." : "Channel saved.");
    setBusy(false);
    onOpenChange(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {mode === "create" && trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {mode === "create" ? "New notification channel" : "Edit notification channel"}
          </DialogTitle>
          <DialogDescription>
            A named destination shared across monitors — incidents are delivered
            here when they open and when they resolve.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="ch-name">Name</Label>
            <Input
              id="ch-name"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ops Slack"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ch-type">Type</Label>
            <Select
              value={type}
              onValueChange={(v) => setType(v as ChannelType)}
              disabled={mode === "edit"}
            >
              <SelectTrigger id="ch-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="slack">Slack</SelectItem>
                <SelectItem value="telegram">Telegram</SelectItem>
                <SelectItem value="email">E-mail</SelectItem>
                <SelectItem value="webhook">Generic webhook</SelectItem>
                <SelectItem value="discord">Discord</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {type === "slack" && (
            <div className="grid gap-2">
              <Label htmlFor="ch-slack">Slack webhook URL</Label>
              <Input
                id="ch-slack"
                required
                type="url"
                value={slackWebhookUrl}
                onChange={(e) => setSlackWebhookUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/T000/B000/XXXX"
                className="font-mono text-[13px]"
              />
            </div>
          )}
          {type === "telegram" && (
            <div className="grid gap-2">
              <Label htmlFor="ch-telegram">Telegram chat ID</Label>
              <Input
                id="ch-telegram"
                required
                value={telegramChatId}
                onChange={(e) => setTelegramChatId(e.target.value)}
                placeholder="-1001234567890"
                className="font-mono text-[13px]"
              />
              <p className="text-[12px] text-muted-foreground">
                The bot token (TELEGRAM_BOT_TOKEN) is configured on the server.
              </p>
            </div>
          )}
          {type === "email" && (
            <div className="grid gap-2">
              <Label htmlFor="ch-email">E-mail address</Label>
              <Input
                id="ch-email"
                required
                type="email"
                value={emailTo}
                onChange={(e) => setEmailTo(e.target.value)}
                placeholder="alerts@example.com"
                className="font-mono text-[13px]"
              />
              <p className="text-[12px] text-muted-foreground">
                Sent through the server's SMTP configuration (SMTP_HOST).
              </p>
            </div>
          )}
          {type === "webhook" && (
            <>
              <div className="grid gap-2">
                <Label htmlFor="ch-webhook-url">Webhook URL</Label>
                <Input
                  id="ch-webhook-url"
                  required
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://hooks.example.com/monitoring"
                  className="font-mono text-[13px]"
                />
                <p className="text-[12px] text-muted-foreground">
                  Receives a JSON POST of each incident (same shape as the
                  per-monitor webhook field).
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ch-webhook-secret">
                  HMAC secret <span className="text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="ch-webhook-secret"
                  type="text"
                  maxLength={256}
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  placeholder="s3cret (signs X-Monitoring-Signature)"
                  className="font-mono text-[13px]"
                />
                <p className="text-[12px] text-muted-foreground">
                  When set, every request carries{" "}
                  <code className="font-mono">X-Monitoring-Signature: sha256=…</code>{" "}
                  — HMAC-SHA256 over the JSON body keyed with this secret.
                </p>
              </div>
            </>
          )}
          {type === "discord" && (
            <div className="grid gap-2">
              <Label htmlFor="ch-discord">Discord webhook URL</Label>
              <Input
                id="ch-discord"
                required
                type="url"
                value={discordWebhookUrl}
                onChange={(e) => setDiscordWebhookUrl(e.target.value)}
                placeholder="https://discord.com/api/webhooks/123456/abcdef"
                className="font-mono text-[13px]"
              />
              <p className="text-[12px] text-muted-foreground">
                Server settings → Integrations → Webhooks in your Discord server.
              </p>
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor="ch-notify-on">Send when</Label>
            <Select
              value={notifyOn}
              onValueChange={(v) => setNotifyOn(v as NotifyOn)}
            >
              <SelectTrigger id="ch-notify-on">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {NOTIFY_ON_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[12px] text-muted-foreground">
              Channels with a preference receive only the matching lifecycle
              events — e.g. a pager that fires on "down" but never on recovery.
            </p>
          </div>
          {error && <p className="text-sm text-down-text">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : mode === "create" ? "Create channel" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Edit + send-test + delete controls for one channel row. */
export function ChannelActions({ channel }: { channel: NotificationChannel }) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [testing, setTesting] = useState(false);

  async function sendTest() {
    setTesting(true);
    const res = await fetch(`/api/notification-channels/${channel.id}/test`, { method: "POST" });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (res.ok && body.ok) {
      toast.success(`Test message sent via "${channel.name}".`);
    } else {
      const messages: Record<string, string> = {
        telegram_not_configured: "Telegram is not configured on this server (TELEGRAM_BOT_TOKEN is missing).",
        smtp_not_configured: "E-mail is not configured on this server (SMTP_HOST is missing).",
        delivery_failed: `Delivery to "${channel.name}" failed.`,
      };
      toast.error(messages[body.error ?? ""] ?? "Test message failed.");
    }
    setTesting(false);
  }

  async function remove() {
    await fetch(`/api/notification-channels/${channel.id}`, { method: "DELETE" });
    toast.success(`Channel "${channel.name}" deleted.`);
    router.refresh();
  }

  return (
    <>
      <span className="inline-flex justify-end gap-1.5">
        <Button variant="outline" size="sm" disabled={testing} onClick={() => void sendTest()}>
          {testing ? "Sending…" : "Send test"}
        </Button>
        <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
          Edit
        </Button>
        <ConfirmAction
          trigger={
            <Button variant="destructive" size="sm">
              Delete
            </Button>
          }
          title={`Delete "${channel.name}"?`}
          description={
            (channel.monitorCount ?? 0) > 0
              ? `${channel.monitorCount} monitor${channel.monitorCount === 1 ? "" : "s"} still reference this channel — they will simply stop using it.`
              : "No monitors reference this channel."
          }
          confirmLabel="Delete channel"
          onConfirm={remove}
        />
      </span>
      {editOpen && (
        <ChannelDialog
          mode="edit"
          open={editOpen}
          onOpenChange={setEditOpen}
          channel={channel}
        />
      )}
    </>
  );
}
