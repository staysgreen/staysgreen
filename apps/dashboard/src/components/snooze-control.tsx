"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellOff } from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@staysgreen/ui";
import type { Monitor } from "@/lib/api";
import {
  SNOOZE_PRESETS,
  buildSnoozePayload,
  formatCountdown,
  isSnoozeActive,
  remainingSnoozeMs,
} from "@/lib/alert-policy";

/** Client-only ticking clock (null before mount to keep SSR deterministic). */
function useNow(intervalMs = 1000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

type SnoozeMonitor = Pick<Monitor, "id" | "name" | "snoozedUntil" | "snoozeReason">;

function untilLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Compact "Snoozed · 1h 20m" badge for the monitor list. */
export function SnoozeIndicator({
  snoozedUntil,
  reason,
  className = "",
}: {
  snoozedUntil: string | null | undefined;
  reason?: string | null;
  className?: string;
}) {
  const now = useNow(30_000);
  const reference = now ?? Date.now();
  if (!isSnoozeActive(snoozedUntil, reference) || !snoozedUntil) return null;
  const remaining = remainingSnoozeMs(snoozedUntil, reference);
  const countdown = now === null ? "" : formatCountdown(remaining);
  return (
    <span
      data-testid="snooze-indicator"
      title={`Alerts snoozed until ${untilLabel(snoozedUntil)}${reason ? ` — ${reason}` : ""}`}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300 ${className}`}
    >
      <BellOff className="size-3" aria-hidden="true" />
      <span>Snoozed{countdown ? ` · ${countdown}` : ""}</span>
    </span>
  );
}

/** Snooze / manage-snooze button + dialog (list actions and detail header). */
export default function SnoozeButton({
  monitor,
  compact = false,
}: {
  monitor: SnoozeMonitor;
  compact?: boolean;
}) {
  const router = useRouter();
  const now = useNow(1000);
  const active = isSnoozeActive(monitor.snoozedUntil, now ?? Date.now());
  const [open, setOpen] = useState(false);
  const [duration, setDuration] = useState("60");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const remaining = remainingSnoozeMs(monitor.snoozedUntil, now ?? Date.now());
  const labelClass = compact ? "hidden sm:inline" : "";

  async function snooze(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const payload = buildSnoozePayload(Number(duration), reason);
    try {
      const res = await fetch(`/api/monitors/${monitor.id}/snooze`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        toast.error(
          res.status === 403
            ? "You don't have permission to snooze this monitor."
            : "Could not snooze alerts. Please try again.",
        );
        return;
      }
      const preset = SNOOZE_PRESETS.find((p) => p.minutes === payload.durationMinutes);
      toast.success(
        `Alerts snoozed for ${preset?.label ?? `${payload.durationMinutes} minutes`}.`,
      );
      setReason("");
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function unsnooze() {
    setBusy(true);
    try {
      const res = await fetch(`/api/monitors/${monitor.id}/snooze`, { method: "DELETE" });
      if (!res.ok) {
        toast.error(
          res.status === 403
            ? "You don't have permission to change this snooze."
            : "Could not unsnooze alerts. Please try again.",
        );
        return;
      }
      toast.success("Notifications resumed.");
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size={compact ? "sm" : "default"}
          aria-label={active ? "Manage snooze" : "Snooze alerts"}
          data-testid="snooze-button"
        >
          <BellOff data-icon="inline-start" />
          <span className={labelClass}>{active ? "Snoozed" : "Snooze"}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" data-testid="snooze-dialog">
        <DialogHeader>
          <DialogTitle>{active ? `${monitor.name} is snoozed` : `Snooze alerts for ${monitor.name}`}</DialogTitle>
          <DialogDescription>
            Checks, status changes and incidents keep running — only notifications for this monitor are
            suppressed. An expired snooze resumes automatically.
          </DialogDescription>
        </DialogHeader>

        {active && monitor.snoozedUntil && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[12.5px]">
            <p className="flex flex-wrap items-center gap-2 font-medium text-amber-800 dark:text-amber-200">
              <BellOff className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Snoozed until {untilLabel(monitor.snoozedUntil)}</span>
              <span className="font-mono text-amber-700 dark:text-amber-300">
                {now === null ? "" : `· ${formatCountdown(remaining)} left`}
              </span>
            </p>
            {monitor.snoozeReason && (
              <p className="mt-1 text-muted-foreground">Reason: {monitor.snoozeReason}</p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2"
              disabled={busy}
              onClick={() => void unsnooze()}
              data-testid="snooze-dialog-unsnooze"
            >
              <Bell data-icon="inline-start" />
              Unsnooze now
            </Button>
          </div>
        )}

        <form onSubmit={snooze} className="space-y-4">
          <div>
            <Label htmlFor="snooze-duration" className="text-[13px]">
              Duration
            </Label>
            <Select value={duration} onValueChange={setDuration}>
              <SelectTrigger id="snooze-duration" className="mt-1.5 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SNOOZE_PRESETS.map((preset) => (
                  <SelectItem key={preset.minutes} value={String(preset.minutes)}>
                    {preset.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              Between 15 minutes and 30 days. Snoozing again replaces the current expiry.
            </p>
          </div>
          <div>
            <Label htmlFor="snooze-reason" className="text-[13px]">
              Reason <span className="text-muted-foreground">(optional)</span>
            </Label>
            <textarea
              id="snooze-reason"
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Planned deploy, known noisy job"
              className="mt-1.5 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
            />
            <p className="mt-1 text-[11.5px] text-muted-foreground">Shown in the monitor list, detail view and audit log (max 500 chars).</p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy} data-testid="snooze-submit">
              {busy ? "..." : active ? "Update snooze" : "Snooze alerts"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Active snooze banner with live countdown + unsnooze button (detail page). */
export function SnoozeBanner({ monitor }: { monitor: Pick<Monitor, "id" | "snoozedUntil" | "snoozeReason"> }) {
  const router = useRouter();
  const now = useNow(1000);
  const [busy, setBusy] = useState(false);
  const reference = now ?? Date.now();
  if (!monitor.snoozedUntil || !isSnoozeActive(monitor.snoozedUntil, reference)) return null;
  const remaining = remainingSnoozeMs(monitor.snoozedUntil, reference);

  async function unsnooze() {
    setBusy(true);
    try {
      const res = await fetch(`/api/monitors/${monitor.id}/snooze`, { method: "DELETE" });
      if (!res.ok) {
        toast.error(
          res.status === 403
            ? "You don't have permission to change this snooze."
            : "Could not unsnooze alerts. Please try again.",
        );
        return;
      }
      toast.success("Notifications resumed.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-testid="snooze-banner"
      role="status"
      className="mb-4 flex flex-col gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[13px] sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <BellOff className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-medium text-amber-800 dark:text-amber-200">
            Alerts snoozed
            {now === null ? "" : ` · ${formatCountdown(remaining)} remaining`}
          </p>
          <p className="mt-0.5 text-muted-foreground">
            Until {untilLabel(monitor.snoozedUntil)} — checks and incidents still run; notifications are suppressed.
            {monitor.snoozeReason ? ` Reason: ${monitor.snoozeReason}` : ""}
          </p>
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => void unsnooze()}
        className="shrink-0 self-start sm:self-auto"
        data-testid="snooze-banner-unsnooze"
      >
        <Bell data-icon="inline-start" />
        {busy ? "..." : "Unsnooze"}
      </Button>
    </div>
  );
}
