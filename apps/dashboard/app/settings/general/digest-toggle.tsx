"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@staysgreen/ui";

/** Send weekday options, 0–6 following getUTCDay() (0 = Sunday). */
const DAY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
  { value: "0", label: "Sunday" },
];

export function DigestToggle({
  workspaceId,
  digestEnabled,
  digestDay,
  emailAvailable,
}: {
  workspaceId: string;
  digestEnabled: boolean;
  digestDay: number;
  /** False when SMTP is not configured server-side. */
  emailAvailable: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(digestEnabled);
  const [day, setDay] = useState(String(digestDay));
  const [busy, setBusy] = useState(false);

  async function patch(body: { digestEnabled?: boolean; digestDay?: number }) {
    setBusy(true);
    const res = await fetch(`/api/workspaces/${workspaceId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not update the digest setting. Please try again.");
      return false;
    }
    router.refresh();
    return true;
  }

  async function toggle(next: boolean) {
    if (next === enabled) return;
    setEnabled(next); // optimistic
    const ok = await patch({ digestEnabled: next });
    if (!ok) setEnabled(!next); // roll back on failure
  }

  async function changeDay(next: string) {
    const previous = day;
    setDay(next);
    const ok = await patch({ digestDay: Number(next) });
    if (!ok) setDay(previous);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[13.5px] font-medium" data-testid="digest-status">
            {enabled ? "On" : "Off"}
          </div>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            E-mails every member a weekly uptime summary (per-monitor status,
            7-day uptime, incidents).
          </p>
        </div>
        <Button
          variant={enabled ? "default" : "outline"}
          size="sm"
          disabled={busy}
          aria-pressed={enabled}
          aria-busy={busy || undefined}
          onClick={() => void toggle(!enabled)}
        >
          {busy ? "Saving…" : enabled ? "Turn off" : "Turn on"}
          <span className="sr-only"> weekly digest</span>
        </Button>
      </div>
      {enabled && (
        <div className="flex items-center gap-2">
          <span className="text-[12.5px] text-muted-foreground">Send on</span>
          <Select value={day} onValueChange={(v) => void changeDay(v)} disabled={busy}>
            <SelectTrigger aria-label="Digest day" className="h-7 w-[150px] text-[12.5px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DAY_OPTIONS.map((d) => (
                <SelectItem key={d.value} value={d.value}>
                  {d.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-[12px] text-muted-foreground">at 09:00 UTC</span>
        </div>
      )}
      {!emailAvailable && (
        <p
          className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground"
          data-testid="digest-email-hint"
        >
          E-mail is disabled on this server (SMTP_HOST not set), so digests will
          not be sent until SMTP is configured.
        </p>
      )}
    </div>
  );
}
