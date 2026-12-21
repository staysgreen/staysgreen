"use client";

import Link from "next/link";
import { Pause, Pencil, Play, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";
import SnoozeButton from "@/components/snooze-control";
import type { Monitor } from "@/lib/api";

/** Inline snooze/pause/resume/delete controls (list + detail). */
export default function MonitorActions({
  monitor,
  compact = false,
  monitorName,
}: {
  monitor: Pick<Monitor, "id" | "name" | "status" | "snoozedUntil" | "snoozeReason">;
  compact?: boolean;
  /** Accessible name context when several rows render the same controls. */
  monitorName?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    const res = await fetch(`/api/monitors/${monitor.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not update the monitor. Please try again.");
      return;
    }
    toast.success(body.status === "paused" ? "Monitor paused." : "Monitor resumed.");
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    const res = await fetch(`/api/monitors/${monitor.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not delete the monitor. Please try again.");
      return;
    }
    toast.success("Monitor deleted.");
    router.push("/");
    router.refresh();
  }

  const size = compact ? "sm" : "default";

  // Compact rows collapse the labels to icons on phones so the monitor name
  // keeps most of the width; full-size actions (detail page) always show text.
  const labelClass = compact ? "hidden sm:inline" : "";
  const suffix = monitorName ? ` ${monitorName}` : "";

  return (
    <span
      className={compact ? "inline-flex gap-1" : "inline-flex flex-wrap justify-end gap-1.5"}
      aria-busy={busy || undefined}
    >
      <Button
        variant="outline"
        size={size}
        asChild
        aria-label={`Edit monitor${suffix}`}
      >
        <Link href={`/monitors/${monitor.id}/edit`}>
          <Pencil data-icon="inline-start" />
          <span className={labelClass}>Edit</span>
        </Link>
      </Button>
      <SnoozeButton monitor={monitor} compact={compact} />
      {monitor.status === "paused" ? (
        <Button
          variant="outline"
          size={size}
          disabled={busy}
          aria-label={`Resume monitor${suffix}`}
          onClick={() => patch({ status: "pending" })}
        >
          <Play data-icon="inline-start" />
          <span className={labelClass}>Resume</span>
        </Button>
      ) : (
        <Button
          variant="outline"
          size={size}
          disabled={busy}
          aria-label={`Pause monitor${suffix}`}
          onClick={() => patch({ status: "paused" })}
        >
          <Pause data-icon="inline-start" />
          <span className={labelClass}>Pause</span>
        </Button>
      )}
      <ConfirmAction
        trigger={
          <Button
            variant="destructive"
            size={size}
            disabled={busy}
            aria-label={`Delete monitor${suffix}`}
          >
            <Trash2 data-icon="inline-start" />
            <span className={labelClass}>Delete</span>
          </Button>
        }
        title={monitorName ? `Delete "${monitorName}"?` : "Delete this monitor?"}
        description="This permanently removes the monitor and all of its check history."
        confirmLabel="Delete"
        onConfirm={remove}
      />
    </span>
  );
}
