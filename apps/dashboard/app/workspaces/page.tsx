import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { apiFetch, normalizeWorkspaces } from "@/lib/api";
import { getSessionToken, getWorkspaceId } from "@/lib/session";
import { WorkspacesPageSkeleton } from "@/components/skeletons";
import { CreateWorkspace } from "./create-workspace";
import { OpenSettingsButton } from "./open-settings-button";
import { Card, CardContent } from "@staysgreen/ui";

export const metadata: Metadata = {
  title: "Workspaces",
};

export const dynamic = "force-dynamic";

const ROLE: Record<string, string> = {
  owner: "text-up-text",
  admin: "text-pending-text",
  member: "",
  viewer: "text-muted-foreground",
};

export default function WorkspacesPage() {
  return (
    <Suspense fallback={<WorkspacesPageSkeleton />}>
      <WorkspacesContent />
    </Suspense>
  );
}

async function WorkspacesContent() {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const res = await apiFetch("/v1/workspaces");
  if (res.status === 401) redirect("/login");
  const workspaces = res.ok ? normalizeWorkspaces(await res.json()) : [];
  // Mirror the API fallback: an unknown or missing cookie means the first workspace.
  const selected = await getWorkspaceId();
  const activeId =
    selected && workspaces.some((w) => w.id === selected) ? selected : workspaces[0]?.id;

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
      <div className="mb-6">
        <h1 className="text-[22px] font-semibold leading-none">Workspaces</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">
          Monitors and status pages live inside workspaces; invite teammates to
          share them.
        </p>
      </div>

      <div className="mb-6 flex flex-col gap-3">
        {workspaces.map((ws) => (
          <Card key={ws.id} className="py-0 transition-colors hover:border-input">
            <CardContent className="flex items-center justify-between gap-4 py-4">
              <div className="min-w-0">
                <div className="text-[14px] font-medium">{ws.name}</div>
                <div
                  className={`mt-0.5 text-[12.5px] ${ROLE[ws.role] ?? "text-muted-foreground"}`}
                >
                  your role: {ws.role}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                {ws.id === activeId && (
                  <span
                    data-testid="workspace-active-badge"
                    className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-up-text"
                  >
                    Active
                  </span>
                )}
                <OpenSettingsButton
                  workspaceId={ws.id}
                  active={ws.id === activeId}
                />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="py-5">
          <CreateWorkspace />
        </CardContent>
      </Card>
    </div>
  );
}
