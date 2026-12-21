import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { apiFetch } from "@/lib/api";
import {
  formatAge,
  isSystemStatusPayload,
  type SystemStatusResponse,
} from "@/lib/system-health";

/**
 * Global worker-liveness banner rendered below the header on every
 * authenticated page. Healthy → nothing rendered. Stale/unavailable → a
 * full-width alert so a broken monitoring pipeline is impossible to miss.
 */
export async function SystemHealthBanner() {
  let status: SystemStatusResponse | null = null;
  let unavailable = false;
  try {
    const res = await apiFetch("/v1/system/status");
    if (res.status === 401) return null;
    if (!res.ok) {
      unavailable = true;
    } else {
      const body: unknown = await res.json();
      if (isSystemStatusPayload(body)) status = body;
      else unavailable = true;
    }
  } catch {
    unavailable = true;
  }

  if (status?.status === "healthy") return null;

  if (!status) {
    return (
      <div
        role="alert"
        data-testid="worker-health-banner"
        data-health-state="unavailable"
        className="border-b border-pending/30 bg-pending/10 text-pending-text"
      >
        <div className="mx-auto flex max-w-5xl items-start gap-2.5 px-4 py-2.5 text-[13px] sm:items-center">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 sm:mt-0" aria-hidden="true" />
          <p>
            <span className="font-medium">System health is unavailable.</span>{" "}
            The dashboard could not load the worker status — monitoring may not
            be running.
          </p>
        </div>
      </div>
    );
  }

  const age = status.heartbeatAgeSeconds;
  return (
    <div
      role="alert"
      data-testid="worker-health-banner"
      data-health-state="stale"
      className="border-b border-down/30 bg-down/10 text-down-text"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-[13px]">
        <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 sm:mt-0" aria-hidden="true" />
          <p className="min-w-0">
            <span className="font-medium">Monitoring worker is stale.</span>{" "}
            {age === null
              ? "No worker heartbeat has been recorded yet."
              : `Last heartbeat ${formatAge(age)}.`}{" "}
            Checks are not running (threshold {status.staleThresholdSeconds}s).
          </p>
        </div>
        {status.canViewDetails ? (
          <Link
            href="/settings/health"
            className="shrink-0 text-[12.5px] font-medium underline underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-sm"
          >
            View system health
          </Link>
        ) : null}
      </div>
    </div>
  );
}
