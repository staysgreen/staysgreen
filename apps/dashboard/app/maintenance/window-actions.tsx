"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MaintenanceWindow, Monitor } from "@/lib/api";
import WindowDialog from "./window-dialog";
import { Button } from "@/components/ui/button";

/** Edit + delete controls for one maintenance window row. */
export default function WindowActions({
  win,
  monitors,
}: {
  win: MaintenanceWindow;
  monitors: Monitor[];
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!confirm(`Delete maintenance window "${win.name}"?`)) return;
    setBusy(true);
    await fetch(`/api/maintenance-windows/${win.id}`, { method: "DELETE" });
    setBusy(false);
    router.refresh();
  }

  return (
    <>
      <span className="inline-flex gap-1.5">
        <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
          Edit
        </Button>
        <Button variant="destructive" size="sm" disabled={busy} onClick={remove}>
          Delete
        </Button>
      </span>
      {editOpen && (
        <WindowDialog
          mode="edit"
          monitors={monitors}
          open={editOpen}
          onOpenChange={setEditOpen}
          window={win}
        />
      )}
    </>
  );
}
