"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/**
 * Opens workspace settings for the row's workspace, switching the active
 * workspace cookie first when this is not the currently selected one.
 */
export function OpenSettingsButton({
  workspaceId,
  active,
}: {
  workspaceId: string;
  active: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function open() {
    if (busy) return;
    setBusy(true);
    try {
      if (!active) {
        const res = await fetch("/api/workspace", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId }),
        });
        if (!res.ok) {
          toast.error("Could not switch workspace. Please try again.");
          return;
        }
      }
      router.push("/settings/general");
    } catch {
      toast.error("Could not switch workspace. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => void open()}
      disabled={busy}
      aria-busy={busy || undefined}
    >
      {busy ? "Opening…" : "Settings"}
      <ChevronRight data-icon="inline-end" className="size-3.5" aria-hidden="true" />
    </Button>
  );
}
