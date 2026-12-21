"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, Input } from "@staysgreen/ui";

/**
 * Inline "Retry / failure threshold" editor on the monitor detail page.
 * PATCHes { failureThreshold } (1..10, clamped client-side to match the API).
 */
export default function ThresholdEditor({
  monitorId,
  value,
}: {
  monitorId: string;
  value: number;
}) {
  const router = useRouter();
  const [v, setV] = useState(String(value));
  const [busy, setBusy] = useState(false);
  const parsed = Number(v);
  const dirty = Number.isFinite(parsed) && parsed >= 1 && parsed <= 10 && parsed !== value;

  async function save() {
    if (!dirty) return;
    setBusy(true);
    const res = await fetch(`/api/monitors/${monitorId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ failureThreshold: Math.min(10, Math.max(1, Math.round(parsed))) }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not update the failure threshold. Please try again.");
      return;
    }
    router.refresh();
  }

  return (
    <span
      data-testid="threshold-editor"
      className="inline-flex items-center gap-2"
      aria-busy={busy || undefined}
    >
      <Input
        id="m-failure-threshold-edit"
        type="number"
        min={1}
        max={10}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
        }}
        disabled={busy}
        aria-label="Retry / failure threshold"
        className="h-7 w-16 px-2 font-mono text-[12.5px]"
      />
      <Button
        variant="outline"
        size="sm"
        disabled={busy || !dirty}
        onClick={() => void save()}
      >
        {busy ? "..." : "Save"}
      </Button>
    </span>
  );
}
