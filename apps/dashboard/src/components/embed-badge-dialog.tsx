"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Image as ImageIcon, Rss } from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@staysgreen/ui";
import { copyText } from "@/lib/clipboard";
import type { StatusPage } from "@/lib/api";

type BadgeStyle = "flat" | "flat-square" | "plastic";
type BadgeUptime = "none" | "24h" | "7d" | "90d";

const STYLE_OPTIONS: Array<{ value: BadgeStyle; label: string }> = [
  { value: "flat", label: "Flat" },
  { value: "flat-square", label: "Flat square" },
  { value: "plastic", label: "Plastic" },
];

const UPTIME_OPTIONS: Array<{ value: BadgeUptime; label: string }> = [
  { value: "none", label: "Status only" },
  { value: "24h", label: "Uptime 24h" },
  { value: "7d", label: "Uptime 7d" },
  { value: "90d", label: "Uptime 90d" },
];

/** Copy helper shared by all snippet buttons. */
async function copySnippet(label: string, value: string) {
  if (await copyText(value)) {
    toast.success(`${label} copied.`);
  } else {
    toast.error(`Could not copy the ${label.toLowerCase()}.`);
  }
}

/**
 * "Embed badge" dialog: pick a badge style and uptime window, preview the
 * SVG, and copy the badge URL / <img> / Markdown snippets.
 */
export function EmbedBadgeDialog({
  page,
  publicUrlBase,
}: {
  page: Pick<StatusPage, "id" | "name" | "slug">;
  publicUrlBase: string;
}) {
  const [style, setStyle] = useState<BadgeStyle>("flat");
  const [uptime, setUptime] = useState<BadgeUptime>("none");
  const [copied, setCopied] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  const badgeUrl = useMemo(() => {
    const base = `${publicUrlBase}/${page.slug}/badge.svg`;
    const params = new URLSearchParams({ style });
    if (uptime !== "none") params.set("uptime", uptime);
    return `${base}?${params.toString()}`;
  }, [publicUrlBase, page.slug, style, uptime]);

  const rssUrl = `${publicUrlBase}/${page.slug}/feed.xml`;
  const atomUrl = `${publicUrlBase}/${page.slug}/atom.xml`;

  const htmlSnippet = `<img src="${badgeUrl}" alt="${page.name} status" height="20">`;
  const markdownSnippet = `![${page.name} status](${badgeUrl})`;

  async function copy(value: string, label: string) {
    await copySnippet(label, value);
    setCopied(label);
    setTimeout(() => setCopied(null), 2000);
  }

  const copyButton = (label: string, value: string, testid: string) => (
    <Button
      variant="outline"
      size="sm"
      data-testid={testid}
      onClick={() => void copy(value, label)}
    >
      {copied === label ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
      {copied === label ? "Copied" : "Copy"}
    </Button>
  );

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          data-testid="embed-badge-button"
          aria-label={`Embed badge for ${page.name}`}
        >
          <ImageIcon data-icon="inline-start" />
          Badge
        </Button>
      </DialogTrigger>
      <DialogContent data-testid="embed-badge-dialog" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Embed badge &amp; feeds</DialogTitle>
          <DialogDescription>
            Add a live status badge or syndication feed for &ldquo;{page.name}&rdquo; to your README,
            docs or website.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={style} onValueChange={(v) => setStyle(v as BadgeStyle)}>
            <SelectTrigger size="sm" data-testid="embed-badge-style" aria-label="Badge style">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STYLE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={uptime} onValueChange={(v) => setUptime(v as BadgeUptime)}>
            <SelectTrigger size="sm" data-testid="embed-badge-uptime" aria-label="Uptime window">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UPTIME_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-3 rounded-lg border border-input bg-muted/40 px-3 py-2">
          {!previewFailed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={badgeUrl}
              alt={`${page.name} status badge preview`}
              height={20}
              data-testid="embed-badge-preview"
              onError={() => setPreviewFailed(true)}
            />
          ) : (
            <span className="text-xs text-muted-foreground" data-testid="embed-badge-preview-empty">
              Preview loads from the status page host.
            </span>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <code
            className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1.5 font-mono text-xs"
            data-testid="embed-badge-url"
            title={badgeUrl}
            tabIndex={0}
          >
            {badgeUrl}
          </code>
          {copyButton("Badge URL", badgeUrl, "embed-badge-copy-url")}
        </div>

        <Tabs defaultValue="html" className="min-w-0">
          <TabsList>
            <TabsTrigger value="html">HTML</TabsTrigger>
            <TabsTrigger value="markdown">Markdown</TabsTrigger>
          </TabsList>
          <TabsContent value="html" className="mt-2 min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <code
                className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md bg-muted px-2 py-1.5 font-mono text-xs"
                data-testid="embed-badge-snippet"
                tabIndex={0}
              >
                {htmlSnippet}
              </code>
              {copyButton("HTML snippet", htmlSnippet, "embed-badge-copy-html")}
            </div>
          </TabsContent>
          <TabsContent value="markdown" className="mt-2 min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <code
                className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md bg-muted px-2 py-1.5 font-mono text-xs"
                data-testid="embed-badge-snippet"
                tabIndex={0}
              >
                {markdownSnippet}
              </code>
              {copyButton("Markdown snippet", markdownSnippet, "embed-badge-copy-markdown")}
            </div>
          </TabsContent>
        </Tabs>

        <div className="space-y-2.5 rounded-lg border border-border p-3">
          <div className="flex items-center gap-2 text-[13px] font-medium">
            <Rss className="size-3.5" />
            Syndication feeds
          </div>
          <p className="text-xs text-muted-foreground">
            RSS 2.0 and Atom 1.0 include incidents, incident updates, announcements and maintenance
            windows. Readers and widgets can fetch them without authentication.
          </p>
          <div className="flex min-w-0 items-center gap-2">
            <span className="w-14 shrink-0 text-xs font-medium text-muted-foreground">RSS 2.0</span>
            <code
              className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1.5 font-mono text-xs"
              data-testid="embed-feed-rss-url"
              title={rssUrl}
            >
              {rssUrl}
            </code>
            {copyButton("RSS feed URL", rssUrl, "embed-feed-copy-rss")}
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="w-14 shrink-0 text-xs font-medium text-muted-foreground">Atom 1.0</span>
            <code
              className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1.5 font-mono text-xs"
              data-testid="embed-feed-atom-url"
              title={atomUrl}
            >
              {atomUrl}
            </code>
            {copyButton("Atom feed URL", atomUrl, "embed-feed-copy-atom")}
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          When a public status page URL is not configured, snippets use a relative path — they work
          when pasted into pages served from the same host as your status page. Degraded, down and
          maintenance states always use their semantic colors; the accent color applies only to the
          operational state.
        </p>
      </DialogContent>
    </Dialog>
  );
}
