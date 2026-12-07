"use client";

import { useState } from "react";
import type { Monitor } from "@/lib/api";
import WindowDialog from "./window-dialog";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";

/** Trigger + dialog for scheduling a new maintenance window. */
export default function NewWindowButton({ monitors }: { monitors: Monitor[] }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus data-icon="inline-start" />
        Schedule maintenance
      </Button>
      {open && (
        <WindowDialog
          mode="create"
          monitors={monitors}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </>
  );
}
