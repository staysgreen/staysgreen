"use client";

import { useState } from "react";
import ChannelDialog from "./channel-dialog";
import { Button } from "@staysgreen/ui";
import { Plus } from "lucide-react";

/** Trigger + dialog for creating a new notification channel. */
export default function NewChannelButton({
  initialOpen = false,
}: {
  /** Onboarding deep link (?new=1) opens the dialog on mount. */
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next && initialOpen) {
      // Drop the deep-link query once the dialog closes so refresh does not reopen it.
      window.history.replaceState(null, "", window.location.pathname);
    }
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus data-icon="inline-start" />
        New channel
      </Button>
      {open && (
        <ChannelDialog
          mode="create"
          open={open}
          onOpenChange={handleOpenChange}
        />
      )}
    </>
  );
}
