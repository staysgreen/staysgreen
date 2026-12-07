"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { MicroLabel } from "@/components/stat";

export interface TransferCandidate {
  userId: string;
  email: string;
}

/**
 * Owner-only workspace lifecycle actions: hand ownership to another member or
 * permanently delete the workspace and everything in it.
 */
export function WorkspaceDangerZone({
  workspaceId,
  workspaceName,
  candidates,
}: {
  workspaceId: string;
  workspaceName: string;
  candidates: TransferCandidate[];
}) {
  const router = useRouter();
  const [targetId, setTargetId] = useState("");
  const [transferring, setTransferring] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [deleting, setDeleting] = useState(false);

  async function transfer() {
    if (!targetId) return;
    setTransferring(true);
    const res = await fetch(`/api/workspaces/${workspaceId}/transfer-ownership`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: targetId }),
    });
    setTransferring(false);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      toast.error(
        body?.error === "already_owner"
          ? "That member is already an owner."
          : "Could not transfer ownership. Please try again.",
      );
      return;
    }
    setTargetId("");
    toast.success("Ownership transferred. You are now an admin.");
    router.refresh();
  }

  async function deleteWorkspace() {
    setDeleting(true);
    const res = await fetch(`/api/workspaces/${workspaceId}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: confirmName }),
    });
    setDeleting(false);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      toast.error(
        body?.error === "name_mismatch"
          ? "The name does not match. Type the exact workspace name."
          : "Could not delete the workspace. Please try again.",
      );
      return;
    }
    toast.success(`Workspace "${workspaceName}" deleted.`);
    router.push("/workspaces");
    router.refresh();
  }

  return (
    <Card className="border-down-text/30">
      <CardHeader>
        <MicroLabel className="block">Danger zone</MicroLabel>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-3">
          <div>
            <p className="text-[13.5px] font-medium">Transfer ownership</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              Make another member the owner. You will be demoted to admin.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Select value={targetId} onValueChange={setTargetId} disabled={candidates.length === 0}>
              <SelectTrigger className="sm:max-w-xs" aria-label="New owner">
                <SelectValue placeholder="Choose a member" />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((candidate) => (
                  <SelectItem key={candidate.userId} value={candidate.userId}>
                    {candidate.email}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              disabled={!targetId || transferring}
              onClick={transfer}
            >
              {transferring ? "Transferring…" : "Transfer ownership"}
            </Button>
          </div>
          {candidates.length === 0 && (
            <p className="text-[12px] text-muted-foreground">
              Invite another member before transferring ownership.
            </p>
          )}
        </div>

        <div className="space-y-3 border-t border-border pt-5">
          <div>
            <p className="text-[13.5px] font-medium">Delete workspace</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              Permanently deletes every monitor, status page, notification channel,
              maintenance window and member in this workspace. This cannot be undone.
            </p>
          </div>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" size="sm">
                Delete workspace
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete “{workspaceName}”?</AlertDialogTitle>
                <AlertDialogDescription>
                  This permanently deletes all of its monitors, status pages and
                  other data. Type the workspace name to confirm.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="grid gap-2">
                <Label htmlFor="delete-workspace-name">Workspace name</Label>
                <Input
                  id="delete-workspace-name"
                  value={confirmName}
                  onChange={(e) => setConfirmName(e.target.value)}
                  placeholder={workspaceName}
                  autoComplete="off"
                />
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel onClick={() => setConfirmName("")}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  disabled={deleting || confirmName.trim() !== workspaceName.trim()}
                  onClick={(event) => {
                    event.preventDefault();
                    void deleteWorkspace();
                  }}
                  variant="destructive"
                >
                  {deleting ? "Deleting…" : "Delete forever"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </CardContent>
    </Card>
  );
}
