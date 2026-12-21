"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, Input } from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";
import { copyText } from "@/lib/clipboard";

interface CopyableUrlProps {
  id: string;
  label: string;
  description?: string;
  value: string;
  testId: string;
  onCopy: () => void;
}

function CopyableUrl({ id, label, description, value, testId, onCopy }: CopyableUrlProps) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-[12px] font-medium text-muted-foreground">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-2">
        <Input
          id={id}
          data-testid={testId}
          readOnly
          value={value}
          onFocus={(e) => e.target.select()}
          className="h-9 min-w-0 flex-1 font-mono text-[12px] sm:text-[12.5px]"
          title={value}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCopy}
          aria-label={`Copy ${label}`}
          className="shrink-0"
        >
          Copy
        </Button>
      </div>
      {description ? (
        <p className="mt-1 text-[11.5px] text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}

/**
 * Push (heartbeat) monitor panel on the detail page: single ping URL plus
 * copyable start/finish lifecycle URLs, token regeneration (destructive — old
 * URLs stop working), running state, last duration and schedule summary.
 * All relative times / next-run labels are pre-rendered server-side.
 */
export default function PushMonitorPanel({
  monitorId,
  pushUrl,
  startUrl,
  finishUrl,
  lastReceived,
  running,
  lastStarted,
  lastFinished,
  lastDuration,
  scheduleLabel,
  nextRunLabel,
  maxRunLabel,
}: {
  monitorId: string;
  pushUrl: string;
  startUrl: string;
  finishUrl: string;
  lastReceived: string | null;
  running: boolean;
  lastStarted: string | null;
  lastFinished: string | null;
  lastDuration: string | null;
  scheduleLabel: string | null;
  nextRunLabel: string | null;
  maxRunLabel: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function copy(value: string, label: string) {
    if (await copyText(value)) {
      toast.success(`${label} copied.`);
    } else {
      toast.error(`Could not copy the ${label.toLowerCase()}. Select it manually.`);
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
    toast.success("Push token regenerated. The old URLs no longer work.");
    router.refresh();
  }

  return (
    <div className="mb-6 rounded-lg border border-border bg-card px-4 py-3.5" data-testid="push-panel">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[13px] font-medium">Heartbeat URLs</p>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            Call a URL with GET or POST; append <code className="font-mono">?msg=note</code>{" "}
            to attach a note to the check.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="push-running-state"
            className={
              running
                ? "inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
                : "inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
            }
          >
            <span
              aria-hidden="true"
              className={
                running
                  ? "size-1.5 animate-pulse rounded-full bg-amber-500"
                  : "size-1.5 rounded-full bg-muted-foreground/50"
              }
            />
            {running ? "Running" : "Idle"}
          </span>
          <span className="text-[12px] text-muted-foreground">
            {running
              ? lastStarted
                ? `Started ${lastStarted}`
                : "Run in progress"
              : lastFinished
                ? `Last finished ${lastFinished}`
                : "No run recorded yet"}
          </span>
        </div>
      </div>

      <div className="space-y-2.5">
        <CopyableUrl
          id="m-push-url"
          testId="push-url"
          label="Single ping URL (heartbeat / finish)"
          value={pushUrl}
          onCopy={() => void copy(pushUrl, "Push URL")}
        />
        <div className="grid gap-2.5 sm:grid-cols-2">
          <CopyableUrl
            id="m-push-start-url"
            testId="push-start-url"
            label="Start URL"
            value={startUrl}
            onCopy={() => void copy(startUrl, "Start URL")}
            description="Call when a run starts."
          />
          <CopyableUrl
            id="m-push-finish-url"
            testId="push-finish-url"
            label="Finish URL"
            value={finishUrl}
            onCopy={() => void copy(finishUrl, "Finish URL")}
            description="Call when the run succeeds."
          />
        </div>
      </div>

      <p className="mt-2.5 text-[12px] text-muted-foreground">
        For two-point heartbeats, call Start when the job begins and Finish when it
        completes. A started run that never finishes is flagged after the max run
        window ({maxRunLabel}).
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border pt-3 text-[12px]">
        <span data-testid="push-last-received" className="text-muted-foreground">
          {lastReceived ? `Last heartbeat ${lastReceived}` : "No heartbeat received yet"}
        </span>
        <span data-testid="push-last-duration" className="text-muted-foreground">
          {lastDuration ? `Last run duration ${lastDuration}` : "No completed run duration yet"}
        </span>
        {scheduleLabel ? (
          <span data-testid="push-schedule" className="font-mono text-[11.5px] text-muted-foreground">
            {scheduleLabel}
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <ConfirmAction
            trigger={
              <Button type="button" variant="outline" size="sm" disabled={busy}>
                Regenerate token
              </Button>
            }
            title="Regenerate the push token?"
            description="This invalidates the current push and start/finish URLs immediately. Any cron job still using them will fail until you update it."
            confirmLabel="Regenerate"
            onConfirm={regenerate}
          />
        </div>
      </div>

      {scheduleLabel && nextRunLabel ? (
        <div
          data-testid="push-schedule-next-run"
          className="mt-3 flex flex-col gap-0.5 rounded-md border border-border bg-muted/30 px-3 py-2 text-[12px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-2"
        >
          <span className="font-medium">Next expected run</span>
          <span className="break-words text-muted-foreground">{nextRunLabel}</span>
        </div>
      ) : !scheduleLabel ? (
        <p className="mt-3 text-[12px] text-muted-foreground">
          No cron schedule — expects a ping within the interval + grace window.
        </p>
      ) : (
        <p className="mt-3 text-[12px] text-muted-foreground">
          The saved cron expression could not be parsed — edit the monitor to fix it.
        </p>
      )}
    </div>
  );
}
