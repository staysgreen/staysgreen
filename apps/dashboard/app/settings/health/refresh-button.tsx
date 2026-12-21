"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@staysgreen/ui";

/** Re-runs the server component fetch without a full page reload. */
export function HealthRefreshButton({ label = "Refresh" }: { label?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      aria-label="Refresh system health"
      onClick={() => startTransition(() => router.refresh())}
    >
      <RefreshCw
        data-icon="inline-start"
        aria-hidden="true"
        className={pending ? "animate-spin" : undefined}
      />
      {pending ? "Refreshing…" : label}
    </Button>
  );
}
