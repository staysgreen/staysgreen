"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export default function AcceptInvite({ token }: { token: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function accept() {
    setBusy(true);
    const res = await fetch("/api/invites/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const body = (await res
      .json()
      .catch(() => ({}))) as { error?: string; workspaceId?: string };
    if (!res.ok) {
      const messages: Record<string, string> = {
        email_mismatch:
          "This invitation was sent to a different e-mail address (you are signed in with another account).",
        invite_expired: "This invitation has expired.",
        invite_not_found:
          "Invitation not found (it may have been used or revoked already).",
        already_a_member: "You are already a member of this workspace.",
      };
      toast.error(messages[body.error ?? ""] ?? "Could not accept the invitation.");
      setBusy(false);
      return;
    }
    toast.success("Invitation accepted — switching to the workspace.");
    setBusy(false);
    router.push("/");
    router.refresh();
  }

  return (
    <>
      <p className="mb-4 text-sm text-muted-foreground">
        Press the button below to accept the invitation.
      </p>
      <Button onClick={accept} disabled={busy} className="w-full">
        {busy ? "..." : "Accept invitation"}
      </Button>
    </>
  );
}
