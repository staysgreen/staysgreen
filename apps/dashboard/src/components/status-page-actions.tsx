"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ExternalLink, Rss, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";
import { EmbedBadgeDialog } from "@/components/embed-badge-dialog";
import { copyText } from "@/lib/clipboard";
import type { StatusPage } from "@/lib/api";

/** Inline design/view/delete controls (list rows). */
export default function StatusPageActions({
  page,
  publicUrlBase,
  compact = false,
}: {
  page: Pick<StatusPage, "id" | "name" | "slug">;
  publicUrlBase: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    const res = await fetch(`/api/status-pages/${page.id}`, {
      method: "DELETE",
    });
    setBusy(false);
    if (!res.ok) {
      toast.error("Could not delete the status page. Please try again.");
      return;
    }
    toast.success("Status page deleted.");
    router.refresh();
  }

  async function copyFeedUrl() {
    const copied = await copyText(`${publicUrlBase}/${page.slug}/feed.xml`);
    if (copied) {
      toast.success("Feed URL copied.");
    } else {
      toast.error("Could not copy the feed URL.");
    }
  }

  const size = compact ? "sm" : "default";

  return (
    <span
      className={
        compact
          ? "inline-flex max-w-full flex-wrap gap-1"
          : "inline-flex max-w-full flex-nowrap gap-1.5"
      }
    >
      <Button variant="outline" size={size} asChild>
        <Link href={`/status-pages/${page.id}`} aria-label={`Design ${page.name} status page`}>
          Design
        </Link>
      </Button>
      <Button variant="outline" size={size} asChild>
        <Link
          href={`/status-pages/${page.id}/subscribers`}
          aria-label={`Subscribers for ${page.name} status page`}
        >
          <Users data-icon="inline-start" />
          Subscribers
        </Link>
      </Button>
      <EmbedBadgeDialog page={page} publicUrlBase={publicUrlBase} />
      {publicUrlBase && (
        <>
          <Button variant="outline" size={size} asChild>
            <a
              href={`${publicUrlBase}/${page.slug}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`View ${page.name} public status page (opens in a new tab)`}
            >
              <ExternalLink data-icon="inline-start" />
              View
            </a>
          </Button>
          <Button
            variant="outline"
            size={size}
            onClick={copyFeedUrl}
            title={`${publicUrlBase}/${page.slug}/feed.xml`}
            aria-label={`Copy RSS feed URL for ${page.name}`}
          >
            <Rss data-icon="inline-start" />
            Feed
          </Button>
        </>
      )}
      <ConfirmAction
        trigger={
          <Button
            variant="destructive"
            size={size}
            disabled={busy}
            aria-label={`Delete ${page.name} status page`}
          >
            Delete
          </Button>
        }
        title="Delete this status page?"
        description={`The public page "${page.name}" will be taken down. Monitors are not deleted.`}
        confirmLabel="Delete"
        onConfirm={remove}
      />
    </span>
  );
}
