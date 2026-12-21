import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  apiFetch,
  type WorkspaceInvite,
  type WorkspaceMember,
} from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { InviteForm } from "./invite-form";
import { InviteActions, MemberActions, MemberRoleSelect } from "./actions";
import {
  MicroLabel,
  Card,
  CardContent,
  CardHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";

export const metadata: Metadata = {
  title: "Members & access",
};

export const dynamic = "force-dynamic";

const INVITE_BADGES: Record<WorkspaceInvite["state"], { label: string; className: string }> = {
  active: { label: "Active", className: "text-up-text" },
  expired: { label: "Expired", className: "text-pending-text" },
  used: { label: "Used", className: "text-muted-foreground" },
};

function InviteBadge({ state }: { state: WorkspaceInvite["state"] }) {
  const badge = INVITE_BADGES[state];
  return (
    <span
      className={`inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
    >
      {badge.label}
    </span>
  );
}

export default async function MembersSettingsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");
  const id = workspace.id;
  const myRole = workspace.role;
  const canManage = myRole === "owner" || myRole === "admin";
  const sp = searchParams ? await searchParams : {};
  // Onboarding deep link: /settings/members?invite=1#invite focuses the form.
  const autoFocusInvite = sp.invite === "1";

  const [membersRes, invitesRes, meRes] = await Promise.all([
    apiFetch(`/v1/workspaces/${id}/members`),
    apiFetch(`/v1/workspaces/${id}/invites`),
    apiFetch("/v1/auth/me"),
  ]);
  if (
    membersRes.status === 401 ||
    membersRes.status === 403 ||
    membersRes.status === 404
  ) {
    redirect("/workspaces");
  }

  const members = membersRes.ok
    ? ((await membersRes.json()) as WorkspaceMember[])
    : [];
  const invites = invitesRes.ok
    ? ((await invitesRes.json()) as WorkspaceInvite[])
    : [];
  const me = meRes.ok ? ((await meRes.json()) as { id: string }) : null;
  const ownerCount = members.filter((m) => m.role === "owner").length;
  const isLastOwner = myRole === "owner" && ownerCount <= 1;

  /** Whether the current user may edit this member's role. */
  function canEditRole(m: WorkspaceMember): boolean {
    if (!canManage) return false;
    // admins cannot touch owners (incl. granting the owner role)
    if (m.role === "owner" && myRole !== "owner") return false;
    // last owner cannot demote themselves
    if (me?.id === m.userId && isLastOwner) return false;
    return true;
  }

  return (
    <div className="space-y-4">
      {isLastOwner && canManage && (
        <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
          You are the only owner of this workspace. Invite another owner before
          changing your own role.
        </p>
      )}

      <Card className="py-0">
        <CardHeader>
          <MicroLabel className="block">Members</MicroLabel>
        </CardHeader>
        <CardContent className="p-0">
          <ul className="divide-y divide-border sm:hidden">
            {members.map((m) => (
              <li key={m.userId} className="px-4 py-3">
                <p className="font-mono text-[12.5px] [overflow-wrap:anywhere]">
                  {m.email}
                </p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  {canEditRole(m) ? (
                    <MemberRoleSelect
                      workspaceId={id}
                      memberUserId={m.userId}
                      memberEmail={m.email}
                      role={m.role}
                      canGrantOwner={myRole === "owner"}
                    />
                  ) : (
                    <span
                      className={`text-[12.5px] ${
                        m.role === "owner"
                          ? "text-up-text"
                          : m.role === "admin"
                            ? "text-pending-text"
                            : "text-muted-foreground"
                      }`}
                    >
                      {m.role}
                    </span>
                  )}
                  {canManage && (
                    <MemberActions
                      workspaceId={id}
                      memberUserId={m.userId}
                      memberEmail={m.email}
                      disabled={m.role === "owner" || m.userId === me?.id}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <Table aria-label="Workspace members">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">E-mail</TableHead>
                  <TableHead>Role</TableHead>
                  {canManage && (
                    <TableHead className="pr-4 text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((m) => (
                  <TableRow key={m.userId}>
                    <TableCell className="whitespace-normal py-2 pl-4 font-mono text-[12.5px] [overflow-wrap:anywhere]">
                      {m.email}
                    </TableCell>
                    <TableCell className="py-2">
                      {canEditRole(m) ? (
                        <MemberRoleSelect
                          workspaceId={id}
                          memberUserId={m.userId}
                          memberEmail={m.email}
                          role={m.role}
                          canGrantOwner={myRole === "owner"}
                        />
                      ) : (
                        <span
                          className={`text-[12.5px] ${
                            m.role === "owner"
                              ? "text-up-text"
                              : m.role === "admin"
                                ? "text-pending-text"
                                : "text-muted-foreground"
                          }`}
                        >
                          {m.role}
                        </span>
                      )}
                    </TableCell>
                    {canManage && (
                      <TableCell className="py-2 pr-4 text-right">
                        <MemberActions
                          workspaceId={id}
                          memberUserId={m.userId}
                          memberEmail={m.email}
                          disabled={m.role === "owner" || m.userId === me?.id}
                        />
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {canManage && (
        <Card id="invite" className="scroll-mt-20">
          <CardHeader>
            <MicroLabel className="block">Invite someone</MicroLabel>
          </CardHeader>
          <CardContent className="pt-0">
            <InviteForm workspaceId={id} autoFocus={autoFocusInvite} />
            {invites.length > 0 && (
              <div className="mt-5">
                <div className="mb-2 text-[13px] font-medium">Invites</div>
                <div>
                  {invites.map((inv, i) => (
                    <div
                      key={inv.id}
                      className={`flex flex-col gap-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 ${
                        i > 0 ? "border-t border-border" : ""
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-2 font-mono text-[12.5px]">
                          <span className="min-w-0 [overflow-wrap:anywhere]">{inv.email}</span>
                          <InviteBadge state={inv.state} />
                        </div>
                        <div className="mt-0.5 text-[12px] text-muted-foreground">
                          {inv.role}
                          {invitedByText(inv)} · expires{" "}
                          {new Date(inv.expiresAt).toLocaleDateString()}
                        </div>
                      </div>
                      <InviteActions
                        workspaceId={id}
                        inviteId={inv.id}
                        token={
                          inv.inviteUrl
                            ? (new URLSearchParams(inv.inviteUrl.split("?")[1] ?? "").get("token") ?? "")
                            : ""
                        }
                        canRevoke={inv.state === "active" || inv.state === "expired"}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function invitedByText(inv: WorkspaceInvite): string {
  if (inv.invitedByName) return ` · invited by ${inv.invitedByName}`;
  if (inv.invitedByEmail) return ` · invited by ${inv.invitedByEmail}`;
  return "";
}
