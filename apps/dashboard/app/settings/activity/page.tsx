import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  apiFetch,
  type AuditLogsPage,
  type WorkspaceMember,
} from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { Activity } from "./activity";

export const metadata: Metadata = {
  title: "Activity",
};

export const dynamic = "force-dynamic";

export default async function ActivitySettingsPage() {
  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");
  const role = workspace.role;
  if (role !== "owner" && role !== "admin") redirect("/settings/general");

  const [membersRes, auditRes] = await Promise.all([
    apiFetch(`/v1/workspaces/${workspace.id}/members`),
    apiFetch(`/v1/workspaces/${workspace.id}/audit-logs?limit=20`),
  ]);
  const members = membersRes.ok
    ? ((await membersRes.json()) as WorkspaceMember[])
    : [];
  const auditPage = auditRes.ok
    ? ((await auditRes.json()) as AuditLogsPage)
    : null;

  return (
    <div>
      <div className="mb-4">
        <h2 className="text-[18px] font-semibold">Activity</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Who changed what in this workspace, most recent first.
        </p>
      </div>
      <Activity
        workspaceId={workspace.id}
        initialLogs={auditPage?.logs ?? []}
        initialHasMore={auditPage?.hasMore ?? false}
        members={members}
      />
    </div>
  );
}
