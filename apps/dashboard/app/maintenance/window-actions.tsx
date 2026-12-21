"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { MaintenanceWindow, Monitor } from "@/lib/api";
import WindowDialog from "./window-dialog";
import { Button } from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";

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
    setBusy(true);
    const res = await fetch(`/api/maintenance-windows/${win.id}`, {
      method: "DELETE",
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not delete the maintenance window. Please try again.");
      return;
    }
    toast.success("Maintenance window deleted.");
    router.refresh();
  }

  return (
    <>
      <span className="inline-flex gap-1.5" aria-busy={busy || undefined}>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setEditOpen(true)}
          aria-label={`Edit maintenance window ${win.name}`}
        >
          Edit
        </Button>
        <ConfirmAction
          trigger={
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              aria-label={`Delete maintenance window ${win.name}`}
            >
              Delete
            </Button>
          }
          title={`Delete maintenance window "${win.name}"?`}
          description="Monitors will stop being silenced by this window immediately. This cannot be undone."
          confirmLabel="Delete window"
          onConfirm={remove}
        />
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
