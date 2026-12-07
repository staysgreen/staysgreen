"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Rename the active workspace. Owner/admin only (enforced again by the API). */
export function WorkspaceNameForm({
  workspaceId,
  name,
}: {
  workspaceId: string;
  name: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);

  const trimmed = value.trim();
  const dirty = trimmed !== name;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!trimmed || !dirty) return;
    setBusy(true);
    const res = await fetch(`/api/workspaces/${workspaceId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: trimmed }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not update the workspace name. Please try again.");
      return;
    }
    setValue(trimmed);
    toast.success("Workspace name updated.");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="grid max-w-md gap-2">
        <Label htmlFor="workspace-name">Name</Label>
        <Input
          id="workspace-name"
          required
          maxLength={80}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Acme production"
        />
      </div>
      <div>
        <Button type="submit" size="sm" disabled={busy || !dirty || !trimmed}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
