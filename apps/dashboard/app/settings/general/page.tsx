import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { apiFetch, type Workspace, type WorkspaceMember } from "@/lib/api";
import { getAccountProfile } from "@/lib/account";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { Card, CardContent, CardHeader, MicroLabel } from "@staysgreen/ui";
import { WorkspaceNameForm } from "./workspace-name-form";
import { DigestToggle } from "./digest-toggle";
import { RetentionForm } from "./retention-form";
import { WorkspaceDangerZone } from "./workspace-danger-zone";

export const metadata: Metadata = {
  title: "General settings",
};

export const dynamic = "force-dynamic";

export default async function GeneralSettingsPage() {
  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");

  const isOwner = workspace.role === "owner";
  const [wsRes, featuresRes, membersRes, account] = await Promise.all([
    apiFetch(`/v1/workspaces/${workspace.id}`),
    apiFetch("/v1/features"),
    isOwner ? apiFetch(`/v1/workspaces/${workspace.id}/members`) : Promise.resolve(null),
    isOwner ? getAccountProfile() : Promise.resolve(null),
  ]);
  const members = membersRes?.ok ? ((await membersRes.json()) as WorkspaceMember[]) : [];
  /** Owners can hand the workspace to any non-owner member. */
  const transferCandidates = members
    .filter((member) => member.userId !== account?.id && member.role !== "owner")
    .map((member) => ({ userId: member.userId, email: member.email }));
  const detail = wsRes.ok ? ((await wsRes.json()) as Workspace) : null;
  const features = featuresRes.ok
    ? ((await featuresRes.json()) as { telegram?: boolean; email?: boolean })
    : null;
  const current = detail ?? workspace;
  const emailAvailable = features?.email !== false; // optimistic on fetch failure
  const canManage = workspace.role === "owner" || workspace.role === "admin";

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <MicroLabel className="block">Workspace name</MicroLabel>
        </CardHeader>
        <CardContent>
          {canManage ? (
            <WorkspaceNameForm
              workspaceId={workspace.id}
              name={current.name}
            />
          ) : (
            <div>
              <p className="text-[13.5px] font-medium">{current.name}</p>
              <p className="mt-1 text-[12px] text-muted-foreground">
                Only workspace owners and admins can rename this workspace.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Weekly digest</MicroLabel>
        </CardHeader>
        <CardContent>
          {canManage ? (
            <DigestToggle
              workspaceId={workspace.id}
              digestEnabled={current.digestEnabled ?? false}
              digestDay={current.digestDay ?? 1}
              emailAvailable={emailAvailable}
            />
          ) : (
            <div>
              <div
                className="text-[13.5px] font-medium"
                data-testid="digest-status"
              >
                {current.digestEnabled ? "On" : "Off"}
              </div>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                E-mails every member a weekly uptime summary (per-monitor status,
                7-day uptime, incidents).
              </p>
              <p className="mt-1 text-[12px] text-muted-foreground">
                Only workspace owners and admins can change this setting.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Check history</MicroLabel>
        </CardHeader>
        <CardContent>
          {current.retention ? (
            <RetentionForm
              workspaceId={workspace.id}
              days={current.retention.days}
              editable={current.retention.editable}
              hint={current.retention.hint}
              canManage={canManage}
            />
          ) : (
            <p className="text-[12px] text-muted-foreground">
              Retention settings could not be loaded. Reload the page to try
              again.
            </p>
          )}
        </CardContent>
      </Card>

      {isOwner && (
        <WorkspaceDangerZone
          workspaceId={workspace.id}
          workspaceName={current.name}
          candidates={transferCandidates}
        />
      )}
    </div>
  );
}
