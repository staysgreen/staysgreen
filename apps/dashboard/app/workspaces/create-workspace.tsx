"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, Input } from "@staysgreen/ui";

export function CreateWorkspace() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      const message = "Could not create the workspace. Please try again.";
      setError(message);
      toast.error(message);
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
    <form onSubmit={submit} aria-busy={busy || undefined}>
      <h2 className="mb-3 text-[13px] font-medium">New workspace</h2>
      {error && (
        <p role="alert" className="mb-2 text-[12.5px] text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Team name"
          aria-label="Workspace name"
          aria-invalid={error ? true : undefined}
          className="flex-1"
        />
        <Button type="submit" disabled={busy} aria-busy={busy || undefined} className="sm:w-auto">
          {busy ? "Creating…" : "Create"}
        </Button>
      </div>
    </form>
  );
}
