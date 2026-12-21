import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { apiFetch, type Monitor } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import {
  ONBOARDING_DISMISSED_COOKIE,
  deriveOnboardingSteps,
  getOnboardingProgress,
  isWorkspaceDismissed,
  shouldShowOnboarding,
  type OnboardingSnapshot,
} from "@/lib/onboarding";
import { MONITOR_TEMPLATES } from "@/lib/monitor-templates";
import MonitorsList from "@/components/monitors-list";
import ImportExportActions from "@/components/import-export-actions";
import { MonitorTabs } from "@/components/monitor-tabs";
import { OnboardingChecklist } from "@/components/onboarding-checklist";
import { MonitorTemplateIcon } from "@/components/monitor-template-icon";
import { MonitorsPageSkeleton } from "@/components/skeletons";
import { Button, Card, CardContent } from "@staysgreen/ui";
import { Activity, ArrowRight, Plus } from "lucide-react";

export const metadata: Metadata = {
  title: "Monitors",
};

export const dynamic = "force-dynamic";

export default function DashboardPage() {
  return (
    <Suspense fallback={<MonitorsPageSkeleton />}>
      <MonitorsContent />
    </Suspense>
  );
}

async function MonitorsContent() {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const [res, meRes, onboardingRes] = await Promise.all([
    apiFetch("/v1/monitors?include=uptime"),
    apiFetch("/v1/auth/me"),
    apiFetch("/v1/onboarding"),
  ]);
  if (res.status === 401) redirect("/login");
  const monitors = (await res.json()) as Monitor[];
  // role comes from the workspace context the API resolved for this request
  const me = meRes.ok ? ((await meRes.json()) as { role: string }) : null;
  const canWrite = me?.role !== "viewer";

  // Setup checklist: progress is derived from live workspace counts and only
  // rendered while something is incomplete and this browser has not dismissed
  // it for this workspace. API errors simply hide the checklist.
  const snapshot = onboardingRes.ok
    ? ((await onboardingRes.json()) as OnboardingSnapshot)
    : null;
  let onboarding: { progress: ReturnType<typeof getOnboardingProgress>; workspaceId: string } | null =
    null;
  if (snapshot) {
    const steps = deriveOnboardingSteps(snapshot);
    const jar = await cookies();
    const dismissed = isWorkspaceDismissed(
      jar.get(ONBOARDING_DISMISSED_COOKIE)?.value,
      snapshot.workspaceId,
    );
    if (shouldShowOnboarding(steps, dismissed)) {
      onboarding = {
        progress: getOnboardingProgress(steps),
        workspaceId: snapshot.workspaceId,
      };
    }
  }

  const up = monitors.filter((m) => m.status === "up").length;
  const degraded = monitors.filter((m) => m.status === "degraded").length;
  const down = monitors.filter((m) => m.status === "down").length;
  const paused = monitors.filter((m) => m.status === "paused").length;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      {/* Page head: tight title + summary, actions right */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold leading-none">Monitors</h1>
          <p className="mt-2 text-[13px] text-muted-foreground">
            {monitors.length} monitors
            {monitors.length > 0 && (
              <>
                {" "}
                · <span className="text-up-text">{up} up</span>
                {degraded > 0 && (
                  <>
                    {" "}
                    · <span className="text-degraded-text">{degraded} degraded</span>
                  </>
                )}
                {down > 0 && (
                  <>
                    {" "}
                    · <span className="text-down-text">{down} down</span>
                  </>
                )}
                {paused > 0 && <> · {paused} paused</>}
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canWrite && (
            <div className="hidden items-center gap-2 sm:flex">
              <ImportExportActions />
            </div>
          )}
          <Link href="/monitors/new">
            <Button size="sm">
              <Plus data-icon="inline-start" />
              New monitor
            </Button>
          </Link>
        </div>
      </div>

      {onboarding ? (
        <OnboardingChecklist
          progress={onboarding.progress}
          workspaceId={onboarding.workspaceId}
        />
      ) : null}

      <MonitorTabs />

      {monitors.length === 0 ? (
        <Card>
          <CardContent className="px-4 py-8 sm:px-6 sm:py-10">
            <div className="mx-auto max-w-2xl text-center">
              <div className="mx-auto mb-3 flex size-9 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground">
                <Activity className="size-4" aria-hidden="true" />
              </div>
              <p className="text-sm text-muted-foreground">No monitors yet.</p>
              <h2 className="mt-1.5 text-[16px] font-semibold tracking-tight">
                Pick a template to create your first monitor
              </h2>
              <p className="mt-1.5 text-[12.5px] text-muted-foreground">
                Every field stays editable — choose a preset below or start from a blank form.
              </p>
            </div>

            <div className="mx-auto mt-6 grid max-w-3xl gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {MONITOR_TEMPLATES.map((template) => (
                <Link
                  key={template.id}
                  href={`/monitors/new?template=${template.id}`}
                  data-testid={`empty-template-${template.id}`}
                  className="group flex items-start gap-2.5 rounded-lg border border-border bg-background/60 p-3 transition-colors hover:border-input hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground transition-colors group-hover:text-foreground">
                    <MonitorTemplateIcon icon={template.icon} className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-1.5">
                      <span className="text-[12.5px] font-medium">{template.name}</span>
                      <ArrowRight
                        className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                        aria-hidden="true"
                      />
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                      {template.tagline}
                    </span>
                  </span>
                </Link>
              ))}
            </div>

            <div className="mt-6 flex justify-center">
              <Link href="/monitors/new">
                <Button size="sm" variant="outline">
                  <Plus data-icon="inline-start" />
                  Create from scratch
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      ) : (
        <MonitorsList monitors={monitors} canWrite={canWrite} />
      )}
    </div>
  );
}
