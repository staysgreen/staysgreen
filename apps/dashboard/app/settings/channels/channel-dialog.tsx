"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { NotificationChannel } from "@/lib/api";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";
import { isRedactedSecret } from "./channel-utils";

type ChannelType = NotificationChannel["type"];
type NotifyOn = NotificationChannel["notifyOn"];

const NOTIFY_ON_OPTIONS: Array<{ value: NotifyOn; label: string }> = [
  { value: "all", label: "All events (down + recovery)" },
  { value: "down_only", label: "Down only" },
  { value: "recovery_only", label: "Recovery only" },
];

const TYPE_OPTIONS: Array<{ value: ChannelType; label: string }> = [
  { value: "slack", label: "Slack" },
  { value: "telegram", label: "Telegram" },
  { value: "email", label: "E-mail" },
  { value: "webhook", label: "Generic webhook" },
  { value: "discord", label: "Discord" },
  { value: "ntfy", label: "ntfy" },
  { value: "gotify", label: "Gotify" },
  { value: "teams", label: "Microsoft Teams" },
  { value: "pagerduty", label: "PagerDuty" },
];

const NTFY_PRIORITY_OPTIONS = [
  { value: "default", label: "Default (3)" },
  { value: "1", label: "1 — Min" },
  { value: "2", label: "2 — Low" },
  { value: "3", label: "3 — Default" },
  { value: "4", label: "4 — High" },
  { value: "5", label: "5 — Max / urgent" },
];

/** Saved secrets come back as "[redacted]" — never pre-fill the sentinel into the form. */
function initialSecret(value: string | null | undefined): string {
  if (!value || isRedactedSecret(value)) return "";
  return value;
}

function hasSavedSecret(value: string | null | undefined): boolean {
  return Boolean(value);
}

function HelpLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="underline underline-offset-2 hover:text-foreground"
    >
      {children}
    </a>
  );
}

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
 * per-type config fields change with the selected type. Secret fields are
 * redacted by the API on edit: leave them blank to keep the saved value.
 */
export default function ChannelDialog({ mode, open, onOpenChange, channel, trigger }: ChannelDialogProps) {
  const router = useRouter();
  const [name, setName] = useState(channel?.name ?? "");
  const [type, setType] = useState<ChannelType>(channel?.type ?? "slack");
  const [slackWebhookUrl, setSlackWebhookUrl] = useState(initialSecret(channel?.slackWebhookUrl));
  const [telegramChatId, setTelegramChatId] = useState(channel?.telegramChatId ?? "");
  const [emailTo, setEmailTo] = useState(channel?.emailTo ?? "");
  const [webhookUrl, setWebhookUrl] = useState(initialSecret(channel?.webhookUrl));
  const [webhookSecret, setWebhookSecret] = useState(initialSecret(channel?.webhookSecret));
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState(initialSecret(channel?.discordWebhookUrl));
  const [ntfyServerUrl, setNtfyServerUrl] = useState(channel?.ntfyServerUrl ?? "");
  const [ntfyTopic, setNtfyTopic] = useState(channel?.ntfyTopic ?? "");
  const [ntfyToken, setNtfyToken] = useState(initialSecret(channel?.ntfyToken));
  const [ntfyPriority, setNtfyPriority] = useState(
    channel?.ntfyPriority != null ? String(channel.ntfyPriority) : "default",
  );
  const [ntfyTags, setNtfyTags] = useState(channel?.ntfyTags ?? "");
  const [gotifyServerUrl, setGotifyServerUrl] = useState(channel?.gotifyServerUrl ?? "");
  const [gotifyAppToken, setGotifyAppToken] = useState(initialSecret(channel?.gotifyAppToken));
  const [gotifyPriority, setGotifyPriority] = useState(
    channel?.gotifyPriority != null ? String(channel.gotifyPriority) : "",
  );
  const [teamsWebhookUrl, setTeamsWebhookUrl] = useState(initialSecret(channel?.teamsWebhookUrl));
  const [pagerdutyRoutingKey, setPagerdutyRoutingKey] = useState(
    initialSecret(channel?.pagerdutyRoutingKey),
  );
  const [notifyOn, setNotifyOn] = useState<NotifyOn>(channel?.notifyOn ?? "all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editing = mode === "edit";

  /** Adds a secret field only when the user typed a value; blank preserves the saved one. */
  function addSecret(target: Record<string, unknown>, field: string, value: string) {
    const trimmed = value.trim();
    if (trimmed.length > 0) target[field] = trimmed;
  }

  function secretPlaceholder(savedValue: string | null | undefined, normal: string): string {
    return editing && hasSavedSecret(savedValue) ? "Saved — leave blank to keep current" : normal;
  }

  function perTypePayload(): Record<string, unknown> {
    if (type === "slack") {
      const payload: Record<string, unknown> = {};
      addSecret(payload, "slackWebhookUrl", slackWebhookUrl);
      return payload;
    }
    if (type === "telegram") return { telegramChatId };
    if (type === "email") return { emailTo };
    if (type === "webhook") {
      const payload: Record<string, unknown> = {};
      addSecret(payload, "webhookUrl", webhookUrl);
      addSecret(payload, "webhookSecret", webhookSecret);
      return payload;
    }
    if (type === "discord") {
      const payload: Record<string, unknown> = {};
      addSecret(payload, "discordWebhookUrl", discordWebhookUrl);
      return payload;
    }
    if (type === "ntfy") {
      const payload: Record<string, unknown> = {
        ntfyServerUrl,
        ntfyTopic,
        ntfyPriority: ntfyPriority === "default" ? null : Number(ntfyPriority),
        ntfyTags: ntfyTags.trim() ? ntfyTags.trim() : null,
      };
      addSecret(payload, "ntfyToken", ntfyToken);
      return payload;
    }
    if (type === "gotify") {
      const payload: Record<string, unknown> = {
        gotifyServerUrl,
        gotifyPriority: gotifyPriority.trim() === "" ? null : Number(gotifyPriority),
      };
      addSecret(payload, "gotifyAppToken", gotifyAppToken);
      return payload;
    }
    if (type === "teams") {
      const payload: Record<string, unknown> = {};
      addSecret(payload, "teamsWebhookUrl", teamsWebhookUrl);
      return payload;
    }
    // pagerduty
    const payload: Record<string, unknown> = {};
    addSecret(payload, "pagerdutyRoutingKey", pagerdutyRoutingKey);
    return payload;
  }

  function payload(): Record<string, unknown> {
    if (editing) {
      // PATCH: only fields of the channel's (immutable) type + notify_on.
      // Blank secret inputs are omitted so the API keeps the stored secret.
      return { name, ...perTypePayload(), notifyOn };
    }
    return { name, type, ...perTypePayload(), notifyOn };
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(
      editing ? `/api/notification-channels/${channel!.id}` : "/api/notification-channels",
      {
        method: editing ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload()),
      },
    );
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setError(
        err.error === "forbidden"
          ? "You need member or higher to manage notification channels."
          : "Check the fields — the name is required and the configuration must match the channel type.",
      );
      setBusy(false);
      return;
    }
    toast.success(editing ? "Channel saved." : "Channel created.");
    setBusy(false);
    onOpenChange(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {mode === "create" && trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {editing ? "Edit notification channel" : "New notification channel"}
          </DialogTitle>
          <DialogDescription>
            A named destination shared across monitors — incidents are delivered
            here when they open and when they resolve.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4 py-2" aria-busy={busy || undefined}>
          <div className="grid gap-2">
            <Label htmlFor="ch-name">Name</Label>
            <Input
              id="ch-name"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ops alerts"
              aria-invalid={error ? true : undefined}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ch-type">Type</Label>
            <Select
              value={type}
              onValueChange={(v) => setType(v as ChannelType)}
              disabled={editing}
            >
              <SelectTrigger id="ch-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {type === "slack" && (
            <div className="grid gap-2">
              <Label htmlFor="ch-slack">Slack webhook URL</Label>
              <Input
                id="ch-slack"
                required={!editing}
                type="url"
                value={slackWebhookUrl}
                onChange={(e) => setSlackWebhookUrl(e.target.value)}
                placeholder={secretPlaceholder(
                  channel?.slackWebhookUrl,
                  "https://hooks.slack.com/services/T000/B000/XXXX",
                )}
                className="font-mono text-[13px]"
              />
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                Create an incoming webhook in Slack:{" "}
                <HelpLink href="https://api.slack.com/messaging/webhooks">Slack webhook guide</HelpLink>
              </p>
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
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                The bot token (TELEGRAM_BOT_TOKEN) is configured on the server.{" "}
                <HelpLink href="https://core.telegram.org/bots/api">Telegram Bot API</HelpLink>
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
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                Sent through the server&apos;s SMTP configuration (SMTP_HOST).
              </p>
            </div>
          )}

          {type === "webhook" && (
            <>
              <div className="grid gap-2">
                <Label htmlFor="ch-webhook-url">Webhook URL</Label>
                <Input
                  id="ch-webhook-url"
                  required={!editing}
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder={secretPlaceholder(
                    channel?.webhookUrl,
                    "https://hooks.example.com/monitoring",
                  )}
                  className="font-mono text-[13px]"
                />
                <p className="text-[12px] leading-relaxed text-muted-foreground">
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
                  type="password"
                  autoComplete="off"
                  maxLength={256}
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  placeholder={secretPlaceholder(
                    channel?.webhookSecret,
                    "s3cret (signs X-Monitoring-Signature)",
                  )}
                  className="font-mono text-[13px]"
                />
                <p className="text-[12px] leading-relaxed text-muted-foreground">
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
                required={!editing}
                type="url"
                value={discordWebhookUrl}
                onChange={(e) => setDiscordWebhookUrl(e.target.value)}
                placeholder={secretPlaceholder(
                  channel?.discordWebhookUrl,
                  "https://discord.com/api/webhooks/123456/abcdef",
                )}
                className="font-mono text-[13px]"
              />
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                Server settings → Integrations → Webhooks in Discord.{" "}
                <HelpLink href="https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks">
                  Discord webhook guide
                </HelpLink>
              </p>
            </div>
          )}

          {type === "ntfy" && (
            <>
              <div className="grid gap-2">
                <Label htmlFor="ch-ntfy-server">ntfy server URL</Label>
                <Input
                  id="ch-ntfy-server"
                  required
                  type="url"
                  value={ntfyServerUrl}
                  onChange={(e) => setNtfyServerUrl(e.target.value)}
                  placeholder="https://ntfy.sh"
                  className="font-mono text-[13px]"
                />
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  Use <code className="font-mono">https://ntfy.sh</code> or your self-hosted
                  server (http is allowed for LAN instances).{" "}
                  <HelpLink href="https://docs.ntfy.sh/publish/">ntfy publishing docs</HelpLink>
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ch-ntfy-topic">Topic</Label>
                <Input
                  id="ch-ntfy-topic"
                  required
                  maxLength={64}
                  value={ntfyTopic}
                  onChange={(e) => setNtfyTopic(e.target.value)}
                  placeholder="staysgreen-alerts"
                  className="font-mono text-[13px]"
                />
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  Letters, digits, underscores and dashes only. Messages POST to{" "}
                  <code className="font-mono">server/topic</code>. Topics are effectively
                  passwords on public servers — pick an unguessable name.
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ch-ntfy-token">
                  Access token <span className="text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="ch-ntfy-token"
                  type="password"
                  autoComplete="off"
                  maxLength={512}
                  value={ntfyToken}
                  onChange={(e) => setNtfyToken(e.target.value)}
                  placeholder={secretPlaceholder(channel?.ntfyToken, "tk_… (for protected topics)")}
                  className="font-mono text-[13px]"
                />
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  Sent as <code className="font-mono">Authorization: Bearer …</code>.{" "}
                  <HelpLink href="https://docs.ntfy.sh/publish/#authentication">
                    ntfy authentication docs
                  </HelpLink>
                </p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="ch-ntfy-priority">Priority (optional)</Label>
                  <Select value={ntfyPriority} onValueChange={setNtfyPriority}>
                    <SelectTrigger id="ch-ntfy-priority">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {NTFY_PRIORITY_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="ch-ntfy-tags">
                    Tags <span className="text-muted-foreground">(optional)</span>
                  </Label>
                  <Input
                    id="ch-ntfy-tags"
                    maxLength={300}
                    value={ntfyTags}
                    onChange={(e) => setNtfyTags(e.target.value)}
                    placeholder="warning,rotating_light"
                    className="font-mono text-[13px]"
                  />
                </div>
              </div>
              <p className="-mt-2 text-[12px] leading-relaxed text-muted-foreground">
                Comma-separated ntfy tags or emoji short codes (up to 10).{" "}
                <HelpLink href="https://docs.ntfy.sh/emojis/">ntfy emoji list</HelpLink>
              </p>
            </>
          )}

          {type === "gotify" && (
            <>
              <div className="grid gap-2">
                <Label htmlFor="ch-gotify-server">Gotify server URL</Label>
                <Input
                  id="ch-gotify-server"
                  required
                  type="url"
                  value={gotifyServerUrl}
                  onChange={(e) => setGotifyServerUrl(e.target.value)}
                  placeholder="https://gotify.example.com"
                  className="font-mono text-[13px]"
                />
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  Base URL of your Gotify server; messages POST to{" "}
                  <code className="font-mono">/message</code>.{" "}
                  <HelpLink href="https://gotify.net/docs/pushmsg">Gotify push docs</HelpLink>
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ch-gotify-token">Application token</Label>
                <Input
                  id="ch-gotify-token"
                  required={!editing}
                  type="password"
                  autoComplete="off"
                  maxLength={512}
                  value={gotifyAppToken}
                  onChange={(e) => setGotifyAppToken(e.target.value)}
                  placeholder={secretPlaceholder(channel?.gotifyAppToken, "A… (Gotify app token)")}
                  className="font-mono text-[13px]"
                />
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  Create an application in Gotify and copy its token — sent as{" "}
                  <code className="font-mono">X-Gotify-Key</code>.{" "}
                  <HelpLink href="https://gotify.net/docs/pushmsg">Gotify app setup</HelpLink>
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ch-gotify-priority">
                  Priority <span className="text-muted-foreground">(optional, 0–10)</span>
                </Label>
                <Input
                  id="ch-gotify-priority"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={10}
                  step={1}
                  value={gotifyPriority}
                  onChange={(e) => setGotifyPriority(e.target.value)}
                  placeholder="Server default (0–10)"
                />
              </div>
            </>
          )}

          {type === "teams" && (
            <div className="grid gap-2">
              <Label htmlFor="ch-teams">Microsoft Teams webhook URL</Label>
              <Input
                id="ch-teams"
                required={!editing}
                type="url"
                value={teamsWebhookUrl}
                onChange={(e) => setTeamsWebhookUrl(e.target.value)}
                placeholder={secretPlaceholder(
                  channel?.teamsWebhookUrl,
                  "https://contoso.webhook.office.com/webhookb2/…",
                )}
                className="font-mono text-[13px]"
              />
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                In Teams, open the channel → Workflows → “When a Teams webhook request
                is received” (or an Incoming Webhook) and paste the URL. Adaptive Cards
                are sent.{" "}
                <HelpLink href="https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook">
                  Teams webhook guide
                </HelpLink>
              </p>
            </div>
          )}

          {type === "pagerduty" && (
            <div className="grid gap-2">
              <Label htmlFor="ch-pagerduty">PagerDuty routing key</Label>
              <Input
                id="ch-pagerduty"
                required={!editing}
                type="password"
                autoComplete="off"
                maxLength={100}
                value={pagerdutyRoutingKey}
                onChange={(e) => setPagerdutyRoutingKey(e.target.value)}
                placeholder={secretPlaceholder(
                  channel?.pagerdutyRoutingKey,
                  "R0123456789ABCDEF… (Events API v2 integration key)",
                )}
                className="font-mono text-[13px]"
              />
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                Events API v2 triggers an incident when a monitor goes down and resolves it
                on recovery (dedup key derived from the monitor). Copy the integration key
                from PagerDuty → Service → Integrations.{" "}
                <HelpLink href="https://developer.pagerduty.com/docs/events-api-v2-overview">
                  PagerDuty Events API v2
                </HelpLink>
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
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              Channels with a preference receive only the matching lifecycle
              events — e.g. a pager that fires on &quot;down&quot; but never on recovery.
            </p>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
              {busy ? "Saving…" : editing ? "Save changes" : "Create channel"}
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
    try {
      const res = await fetch(`/api/notification-channels/${channel.id}/test`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && body.ok) {
        toast.success(`Test message sent via "${channel.name}".`);
      } else {
        const messages: Record<string, string> = {
          telegram_not_configured: "Telegram is not configured on this server (TELEGRAM_BOT_TOKEN is missing).",
          smtp_not_configured: "E-mail is not configured on this server (SMTP_HOST is missing).",
          missing_config: "Channel configuration is incomplete — edit it and try again.",
          delivery_failed: `Delivery to "${channel.name}" failed.`,
        };
        toast.error(messages[body.error ?? ""] ?? "Test message failed.");
      }
    } catch {
      toast.error("Test message failed.");
    } finally {
      setTesting(false);
    }
    router.refresh();
  }

  async function remove() {
    const res = await fetch(`/api/notification-channels/${channel.id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      toast.error(`Could not delete channel "${channel.name}". Please try again.`);
      return;
    }
    toast.success(`Channel "${channel.name}" deleted.`);
    router.refresh();
  }

  return (
    <>
      <span className="inline-flex justify-end gap-1.5" aria-busy={testing || undefined}>
        <Button
          variant="outline"
          size="sm"
          disabled={testing}
          onClick={() => void sendTest()}
          aria-label={`Send test to ${channel.name}`}
        >
          {testing ? "Sending…" : "Send test"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setEditOpen(true)}
          aria-label={`Edit channel ${channel.name}`}
        >
          Edit
        </Button>
        <ConfirmAction
          trigger={
            <Button
              variant="destructive"
              size="sm"
              aria-label={`Delete channel ${channel.name}`}
            >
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
