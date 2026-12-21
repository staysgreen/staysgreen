import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { apiFetch, type Monitor } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import MonitorsList from "@/components/monitors-list";
import ImportExportActions from "@/components/import-export-actions";
import { MonitorTabs } from "@/components/monitor-tabs";
import { MonitorsPageSkeleton } from "@/components/skeletons";
import { Button, Card, CardContent } from "@staysgreen/ui";
import { Plus } from "lucide-react";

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

  const [res, meRes] = await Promise.all([
    apiFetch("/v1/monitors?include=uptime"),
    apiFetch("/v1/auth/me"),
  ]);
  if (res.status === 401) redirect("/login");
  const monitors = (await res.json()) as Monitor[];
  // role comes from the workspace context the API resolved for this request
  const me = meRes.ok ? ((await meRes.json()) as { role: string }) : null;
  const canWrite = me?.role !== "viewer";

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

      <MonitorTabs />

      {monitors.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">No monitors yet.</p>
            <Link href="/monitors/new">
              <Button size="sm">
                <Plus data-icon="inline-start" />
                Create your first monitor
              </Button>
            </Link>
          </CardContent>
        </Card>
      ) : (
        <MonitorsList monitors={monitors} canWrite={canWrite} />      )}
    </div>
  );
}
