"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, Input, Label } from "@staysgreen/ui";

const MIN_DAYS = 1;
const MAX_DAYS = 3650;

/**
 * Workspace check-history retention. The API decides whether the field is
 * editable; a deployment can manage it centrally. The server rejects locked
 * updates too, so disabling the input here is only UX.
 */
export function RetentionForm({
  workspaceId,
  days,
  editable,
  hint,
  canManage,
}: {
  workspaceId: string;
  days: number;
  editable: boolean;
  hint?: string | null;
  canManage: boolean;
}) {
  const router = useRouter();
  const [value, setValue] = useState(String(days));
  const [busy, setBusy] = useState(false);

  const locked = !editable || !canManage;
  const parsed = Number(value);
  const valid = Number.isInteger(parsed) && parsed >= MIN_DAYS && parsed <= MAX_DAYS;
  const dirty = valid && parsed !== days;

  async function patch(next: number | null) {
    setBusy(true);
    const res = await fetch(`/api/workspaces/${workspaceId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ retentionDays: next }),
    });
    setBusy(false);

    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      toast.error(
        body?.message ??
          (res.status === 409
            ? "This setting is managed by your deployment."
            : "Could not update retention. Please try again."),
      );
      return;
    }

    toast.success("Check history retention updated.");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid w-full max-w-[220px] gap-2">
          <Label htmlFor="retention-days">Keep check history for</Label>
          <div className="flex items-center gap-2">
            <Input
              id="retention-days"
              type="number"
              inputMode="numeric"
              min={MIN_DAYS}
              max={MAX_DAYS}
              step={1}
              value={value}
              disabled={locked || busy}
              aria-describedby="retention-hint"
              onChange={(e) => setValue(e.target.value)}
            />
            <span className="text-[12.5px] text-muted-foreground">days</span>
          </div>
        </div>
        {!locked && (
          <Button
            type="button"
            size="sm"
            disabled={busy || !dirty}
            aria-busy={busy || undefined}
            onClick={() => void patch(parsed)}
          >
            {busy ? "Saving…" : "Save"}
          </Button>
        )}
        {!locked && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setValue(String(days));
              void patch(null);
            }}
          >
            Reset to server default
          </Button>
        )}
      </div>

      <p id="retention-hint" className="text-[12px] text-muted-foreground">
        Raw check results older than this are deleted automatically. Uptime
        summaries and status-page history are kept separately.
      </p>

      {!editable && (
        <p
          className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground"
          data-testid="retention-locked-hint"
        >
          {hint ?? "This setting is managed by your deployment."}
        </p>
      )}
      {editable && !canManage && (
        <p className="text-[12px] text-muted-foreground">
          Only workspace owners and admins can change retention.
        </p>
      )}
    </div>
  );
}
