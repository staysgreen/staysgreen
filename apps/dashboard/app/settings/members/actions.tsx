"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";
import { copyText } from "@/lib/clipboard";
import { Copy, X } from "lucide-react";

const ROLE_OPTIONS = ["admin", "member", "viewer"] as const;

const ROLE_ERRORS: Record<string, string> = {
  last_owner: "The workspace needs at least one owner, so your role can't change.",
  cannot_change_owner: "Only owners can change an owner's role.",
  cannot_grant_owner: "Only owners can grant the owner role.",
  forbidden: "You don't have permission to change this role.",
};

export function MemberRoleSelect({
  workspaceId,
  memberUserId,
  memberEmail,
  role,
  canGrantOwner = false,
}: {
  workspaceId: string;
  memberUserId: string;
  memberEmail?: string;
  role: string;
  /** Only owners may assign the owner role. */
  canGrantOwner?: boolean;
}) {
  const router = useRouter();
  const [value, setValue] = useState(role);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: string) {
    const previous = value;
    if (next === previous) return;
    setValue(next); // optimistic update
    setError(null);
    setSaving(true);
    const res = await fetch(`/api/workspaces/${workspaceId}/members/${memberUserId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: next }),
    });
    setSaving(false);
    if (!res.ok) {
      setValue(previous); // roll back on failure
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(ROLE_ERRORS[body.error ?? ""] ?? "Could not update the role.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="inline-flex flex-col items-start">
      <Select value={value} onValueChange={(v) => void change(v)} disabled={saving}>
        <SelectTrigger
          aria-label={`Role for ${memberEmail ?? memberUserId}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `role-error-${memberUserId}` : undefined}
          className="h-7 w-[120px] text-[12.5px]"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {canGrantOwner && <SelectItem value="owner">Owner</SelectItem>}
          {ROLE_OPTIONS.map((r) => (
            <SelectItem key={r} value={r}>
              {r.charAt(0).toUpperCase() + r.slice(1)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error && (
        <p id={`role-error-${memberUserId}`} role="alert" className="mt-1 text-[11px] text-down-text">
          {error}
        </p>
      )}
    </div>
  );
}

export function MemberActions({
  workspaceId,
  memberUserId,
  memberEmail,
  disabled,
}: {
  workspaceId: string;
  memberUserId: string;
  memberEmail?: string;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    const res = await fetch(`/api/workspaces/${workspaceId}/members/${memberUserId}`, {
      method: "DELETE",
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not remove the member. Please try again.");
      return;
    }
    toast.success("Member removed.");
    router.refresh();
  }

  if (disabled) {
    return <span className="text-[12.5px] text-muted-foreground">—</span>;
  }

  return (
    <ConfirmAction
      trigger={
        <Button
          variant="destructive"
          size="sm"
          disabled={busy}
          aria-label={`Remove member ${memberEmail ?? memberUserId}`}
        >
          Remove
        </Button>
      }
      title={memberEmail ? `Remove ${memberEmail}?` : "Remove this member?"}
      description="They will immediately lose access to this workspace and its monitors."
      confirmLabel="Remove"
      onConfirm={remove}
    />
  );
}

export function InviteActions({
  workspaceId,
  inviteId,
  token,
  canRevoke,
}: {
  workspaceId: string;
  inviteId: string;
  token: string;
  /** Only pending (active/expired) invites can be revoked. */
  canRevoke: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function revoke() {
    setBusy(true);
    const res = await fetch(`/api/workspaces/${workspaceId}/invites/${inviteId}`, {
      method: "DELETE",
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not revoke the invitation. Please try again.");
      return;
    }
    toast.success("Invitation revoked.");
    router.refresh();
  }

  async function copyLink() {
    const url = `${window.location.origin}/invite?token=${token}`;
    if (await copyText(url)) {
      toast.success("Invite link copied.");
    } else {
      toast.error("Could not copy the invite link.");
    }
  }

  if (!canRevoke && !token) {
    return <span className="text-[12.5px] text-muted-foreground">—</span>;
  }

  return (
    <span className="inline-flex shrink-0 gap-1.5">
      {token && (
        <Button variant="outline" size="sm" disabled={busy} onClick={copyLink}>
          <Copy className="size-3" />
          Copy link
        </Button>
      )}
      {canRevoke && (
        <ConfirmAction
          trigger={
            <Button variant="destructive" size="sm" disabled={busy}>
              <X className="size-3" />
              Revoke
            </Button>
          }
          title="Revoke this invitation?"
          description="The invite link will stop working immediately."
          confirmLabel="Revoke"
          onConfirm={revoke}
        />
      )}
    </span>
  );
}
