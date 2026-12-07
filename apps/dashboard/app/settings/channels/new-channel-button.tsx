"use client";

import { useState } from "react";
import ChannelDialog from "./channel-dialog";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";

/** Trigger + dialog for creating a new notification channel. */
export default function NewChannelButton() {
  const [open, setOpen] = useState(false);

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
          onOpenChange={setOpen}
        />
      )}
    </>
  );
}
