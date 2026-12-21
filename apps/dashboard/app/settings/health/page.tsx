import { redirect } from "next/navigation";
import { Suspense } from "react";
import { TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Skeleton,
} from "@staysgreen/ui";
import { apiFetch } from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { getSessionToken } from "@/lib/session";
import {
  isSystemHealthPayload,
  type SystemHealthResponse,
} from "@/lib/system-health";
import { HealthRefreshButton } from "./refresh-button";
import { SystemHealthView } from "./system-health";

export const dynamic = "force-dynamic";

function SystemHealthSkeleton() {
  return (
    <div className="space-y-4" data-testid="system-health-loading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Skeleton className="h-[18px] w-36 rounded-md" />
          <Skeleton className="mt-2.5 h-3 w-64" />
        </div>
        <Skeleton className="h-8 w-24 rounded-md" />
      </div>
      <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10">
        <div className="flex items-center gap-3">
          <Skeleton className="size-8 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-3 w-24" />
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-3">
        <Skeleton className="h-4 w-24" />
        <div className="grid gap-3 md:grid-cols-2">
          {Array.from({ length: 2 }, (_, i) => (
            <div key={i} className="rounded-xl bg-card p-4 ring-1 ring-foreground/10">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="mt-3 h-3 w-28" />
              <div className="mt-4 grid grid-cols-2 gap-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function SystemHealthSettingsPage() {
  return (
    <Suspense fallback={<SystemHealthSkeleton />}>
      <SystemHealthContent />
    </Suspense>
  );
}

async function SystemHealthContent() {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");
  const canManage = workspace.role === "owner" || workspace.role === "admin";
  if (!canManage) redirect("/settings/general");

  let health: SystemHealthResponse | null = null;
  let error: string | null = null;
  try {
    const res = await apiFetch("/v1/system/health");
    if (res.status === 401) redirect("/login");
    if (res.status === 403) redirect("/settings/general");
    if (!res.ok) {
      error = `The API returned HTTP ${res.status}.`;
    } else {
      const body: unknown = await res.json();
      if (isSystemHealthPayload(body)) {
        health = body;
      } else {
        error = "The API returned an unexpected health response.";
      }
    }
  } catch {
    error = "Could not reach the API. Check that the API container is running.";
  }

  if (!health) {
    return (
      <div className="space-y-4" data-testid="system-health">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold">System health</h2>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Worker liveness and database reachability.
            </p>
          </div>
          <HealthRefreshButton label="Try again" />
        </div>
        <Alert variant="destructive" data-testid="system-health-error">
          <TriangleAlert />
          <AlertTitle>Could not load system health</AlertTitle>
          <AlertDescription>
            {error ?? "An unknown error occurred while loading system health."}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return <SystemHealthView health={health} />;
}
