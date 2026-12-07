"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmAction } from "@/components/confirm-action";
import { copyText } from "@/lib/clipboard";

/**
 * Push (heartbeat) monitor panel on the detail page: the public push URL with
 * a copy button, token regeneration (destructive — old URL stops working) and
 * the last received heartbeat. `lastReceived` is pre-rendered server-side.
 */
export default function PushMonitorPanel({
  monitorId,
  pushUrl,
  lastReceived,
}: {
  monitorId: string;
  pushUrl: string;
  lastReceived: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function copy() {
    if (await copyText(pushUrl)) {
      toast.success("Push URL copied.");
    } else {
      toast.error("Could not copy the push URL. Select it manually.");
    }
  }

  async function regenerate() {
    setBusy(true);
    const res = await fetch(`/api/monitors/${monitorId}/regenerate-token`, {
      method: "POST",
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not regenerate the token. Please try again.");
      return;
    }
    toast.success("Push token regenerated. The old URL no longer works.");
    router.refresh();
  }

  return (
    <div className="mb-6 rounded-lg border border-border bg-card px-4 py-3.5">
      <p className="text-[13px] font-medium">Push URL</p>
      <p className="mb-2.5 text-[12px] text-muted-foreground">
        Have your cron job or service hit this URL (GET or POST) after every
        successful run — add <code className="font-mono">?msg=note</code> for a
        note on the check.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="m-push-url"
          data-testid="push-url"
          readOnly
          value={pushUrl}
          onFocus={(e) => e.target.select()}
          className="h-9 w-full font-mono text-[12.5px] sm:max-w-md sm:flex-1"
        />
        <div className="flex w-full flex-wrap items-center gap-2 sm:contents">
          <Button variant="outline" size="sm" onClick={copy} disabled={busy}>
            Copy
          </Button>
          <ConfirmAction
            trigger={
              <Button variant="outline" size="sm" disabled={busy}>
                Regenerate token
              </Button>
            }
            title="Regenerate the push token?"
            description="This invalidates the current push URL immediately. Any cron job still using it will fail until you update it."
            confirmLabel="Regenerate"
            onConfirm={regenerate}
          />
          <span className="ml-auto text-[12px] text-muted-foreground">
            {lastReceived ? `Last received ${lastReceived}` : "No heartbeat received yet"}
          </span>
        </div>
      </div>
    </div>
  );
}
