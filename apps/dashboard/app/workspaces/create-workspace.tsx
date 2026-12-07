"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function CreateWorkspace() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      toast.error("Could not create the workspace. Please try again.");
      setBusy(false);
      return;
    }
    const created = (await res.json().catch(() => null)) as { id?: unknown } | null;
    const id = typeof created?.id === "string" ? created.id : null;
    setName("");
    if (!id) {
      setBusy(false);
      toast.success(`Workspace "${name}" created.`);
      router.refresh();
      return;
    }
    // Make the new workspace the active one so the dashboard reflects it.
    const switched = await fetch("/api/workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: id }),
    })
      .then((r) => r.ok)
      .catch(() => false);
    setBusy(false);
    if (!switched) {
      toast.success(`Workspace "${name}" created.`);
      router.refresh();
      return;
    }
    toast.success(`Workspace "${name}" created — switched to it.`);
    router.push("/");
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="mb-3 text-[13px] font-medium">New workspace</div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Team name"
          aria-label="Workspace name"
          className="flex-1"
        />
        <Button type="submit" disabled={busy} className="sm:w-auto">
          {busy ? "..." : "Create"}
        </Button>
      </div>
    </form>
  );
}
