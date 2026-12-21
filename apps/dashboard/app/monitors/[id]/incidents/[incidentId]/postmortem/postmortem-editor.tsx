"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bold,
  Braces,
  Code2,
  Columns2,
  Eye,
  Globe,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Lock,
  PencilLine,
} from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  Label,
  MicroLabel,
  cn,
} from "@staysgreen/ui";
import { MarkdownLite } from "@staysgreen/ui/markdown";
import type { Incident, Monitor } from "@/lib/api";

const ROOT_CAUSE_MAX = 500;
const POSTMORTEM_MAX = 20000;
type Visibility = "private" | "public";
type ViewMode = "split" | "write" | "preview";

function visibilityOf(incident: Incident): Visibility {
  if (incident.postmortemVisibility) return incident.postmortemVisibility;
  return incident.postmortemPublishedAt ? "public" : "private";
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

export function PostmortemEditor({
  monitor,
  incident,
  canWrite,
}: {
  monitor: Monitor;
  incident: Incident;
  canWrite: boolean;
}) {
  const router = useRouter();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const initialVisibility = visibilityOf(incident);

  const [rootCause, setRootCause] = useState(incident.rootCause ?? "");
  const [postmortem, setPostmortem] = useState(incident.postmortem ?? "");
  const [visibility, setVisibility] = useState<Visibility>(initialVisibility);
  const [saved, setSaved] = useState({
    rootCause: incident.rootCause ?? "",
    postmortem: incident.postmortem ?? "",
    visibility: initialVisibility,
  });
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nextRoot = rootCause.trim() === "" ? null : rootCause.trim();
  const nextPostmortem = postmortem.trim() === "" ? null : postmortem;
  const dirty =
    (nextRoot ?? "") !== saved.rootCause ||
    (nextPostmortem ?? "") !== saved.postmortem ||
    visibility !== saved.visibility;

  const publicMissingText = visibility === "public" && nextPostmortem === null;

  async function save() {
    if (!canWrite || busy || !dirty) return;
    setError(null);
    if (visibility === "public" && !nextPostmortem) {
      setError("Add postmortem text before marking it public.");
      return;
    }
    setBusy(true);
    const res = await fetch(`/api/monitors/${monitor.id}/incidents/${incident.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        rootCause: nextRoot,
        postmortem: nextPostmortem,
        postmortemVisibility: visibility,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      let code: string | undefined;
      try {
        code = ((await res.json()) as { error?: string }).error;
      } catch {
        code = undefined;
      }
      setError(
        res.status === 403
          ? "You don't have permission to edit this postmortem."
          : code === "postmortem_required"
            ? "Add postmortem text before marking it public."
            : res.status === 400
              ? `Check the fields — root cause max ${ROOT_CAUSE_MAX} chars, postmortem max ${POSTMORTEM_MAX}.`
              : `Saving failed (${res.status}).`,
      );
      return;
    }
    const updated = (await res.json()) as Incident;
    const updatedVisibility = visibilityOf(updated);
    setRootCause(updated.rootCause ?? "");
    setPostmortem(updated.postmortem ?? "");
    setVisibility(updatedVisibility);
    setSaved({
      rootCause: updated.rootCause ?? "",
      postmortem: updated.postmortem ?? "",
      visibility: updatedVisibility,
    });
    toast.success(
      updatedVisibility === "public"
        ? "Postmortem saved — visible on public status pages."
        : "Postmortem saved — private to your dashboard.",
    );
    router.refresh();
  }

  // Cmd/Ctrl+S saves from anywhere on the page.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (dirty && !busy && canWrite) void save();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function applyFormat(kind: "heading" | "bold" | "italic" | "bullet" | "ordered" | "code" | "codeblock" | "link") {
    if (!canWrite) return;
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? postmortem.length;
    const end = textarea?.selectionEnd ?? postmortem.length;
    const selected = postmortem.slice(start, end);
    let next = postmortem;
    let selStart = start;
    let selEnd = end;

    const wrap = (prefix: string, suffix: string, placeholder: string) => {
      const inner = selected || placeholder;
      next = postmortem.slice(0, start) + prefix + inner + suffix + postmortem.slice(end);
      selStart = start + prefix.length;
      selEnd = selStart + inner.length;
    };
    const prefixLines = (prefix: (index: number) => string) => {
      const lineStart = postmortem.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const nextBreak = postmortem.indexOf("\n", end);
      const blockEnd = selected.includes("\n") ? end : nextBreak === -1 ? postmortem.length : nextBreak;
      const block = postmortem.slice(lineStart, blockEnd);
      const lines = block
        .split("\n")
        .map((line, index) => `${prefix(index)}${line}`)
        .join("\n");
      next = postmortem.slice(0, lineStart) + lines + postmortem.slice(blockEnd);
      selStart = lineStart;
      selEnd = lineStart + lines.length;
    };

    if (kind === "bold") wrap("**", "**", "bold text");
    else if (kind === "italic") wrap("*", "*", "italic text");
    else if (kind === "code") wrap("`", "`", "code");
    else if (kind === "codeblock") wrap("```\n", "\n```", "code");
    else if (kind === "link") wrap("[", "](https://example.com)", "link text");
    else if (kind === "heading") prefixLines(() => "## ");
    else if (kind === "bullet") prefixLines(() => "- ");
    else if (kind === "ordered") prefixLines((index) => `${index + 1}. `);

    setPostmortem(next);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(selStart, selEnd);
    });
  }

  const toolbar = useMemo(
    () =>
      [
        { kind: "heading" as const, label: "Heading", icon: Heading2 },
        { kind: "bold" as const, label: "Bold", icon: Bold },
        { kind: "italic" as const, label: "Italic", icon: Italic },
        { kind: "bullet" as const, label: "Bullet list", icon: List },
        { kind: "ordered" as const, label: "Numbered list", icon: ListOrdered },
        { kind: "code" as const, label: "Inline code", icon: Code2 },
        { kind: "codeblock" as const, label: "Code block", icon: Braces },
        { kind: "link" as const, label: "Link", icon: Link2 },
      ],
    [],
  );

  const showEditor = viewMode === "split" || viewMode === "write";
  const showPreview = viewMode === "split" || viewMode === "preview";

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-28 sm:py-10">
      <Link
        href={`/monitors/${monitor.id}`}
        className="mb-5 inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        Back to {monitor.name}
      </Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <MicroLabel className="block">Incident postmortem</MicroLabel>
          <h1 className="mt-1 text-[22px] leading-tight font-semibold">
            {incident.message?.trim() || "Incident details"}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted-foreground">
            <span className="font-medium text-foreground">{monitor.name}</span>
            <span aria-hidden="true">·</span>
            <span>Started {formatDateTime(incident.startedAt)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {incident.resolvedAt
                ? `Resolved ${formatDateTime(incident.resolvedAt)}`
                : "Ongoing"}
            </span>
            {saved.visibility === "public" ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-up/30 bg-up/10 px-2 py-0.5 text-[10.5px] font-medium text-up-text">
                <Globe className="size-3" aria-hidden="true" />
                Public
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                <Lock className="size-3" aria-hidden="true" />
                Private
              </span>
            )}
          </p>
        </div>
        {!canWrite && (
          <span className="rounded-full border border-border bg-muted px-2.5 py-1 text-[11px] text-muted-foreground">
            Read-only (viewer)
          </span>
        )}
      </div>

      {!canWrite && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-[12.5px] text-muted-foreground"
        >
          You have read-only access. Private postmortems are visible here in the dashboard,
          but only members, admins and owners can edit or change visibility.
        </p>
      )}

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <MicroLabel className="block">Visibility</MicroLabel>
            <p className="text-[12.5px] text-muted-foreground">
              Choose who can read this postmortem. Private postmortems stay in the dashboard;
              public ones appear as a link from status-page incident entries.
            </p>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                  visibility === "private"
                    ? "border-foreground/40 bg-muted/40 ring-1 ring-foreground/15"
                    : "border-border hover:bg-muted/30",
                  !canWrite && "cursor-default opacity-80",
                )}
              >
                <input
                  type="radio"
                  name="postmortem-visibility"
                  value="private"
                  checked={visibility === "private"}
                  disabled={!canWrite}
                  onChange={() => setVisibility("private")}
                  className="sr-only"
                />
                <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-[13.5px] font-medium">
                    Private
                    {visibility === "private" && (
                      <span className="rounded-full bg-foreground px-1.5 py-0.5 text-[10px] font-medium text-background">
                        Selected
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[12px] text-muted-foreground">
                    Only visible to workspace members in the dashboard. Never returned by
                    public APIs, feeds or status pages.
                  </span>
                </span>
              </label>
              <label
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                  visibility === "public"
                    ? "border-up/40 bg-up/5 ring-1 ring-up/20"
                    : "border-border hover:bg-muted/30",
                  !canWrite && "cursor-default opacity-80",
                )}
              >
                <input
                  type="radio"
                  name="postmortem-visibility"
                  value="public"
                  checked={visibility === "public"}
                  disabled={!canWrite}
                  onChange={() => setVisibility("public")}
                  className="sr-only"
                />
                <Globe className="mt-0.5 size-4 shrink-0 text-up-text" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-[13.5px] font-medium">
                    Public
                    {visibility === "public" && (
                      <span className="rounded-full bg-up px-1.5 py-0.5 text-[10px] font-medium text-white">
                        Selected
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[12px] text-muted-foreground">
                    Shown on the public status page through a “Read the postmortem” link on
                    the incident.
                  </span>
                </span>
              </label>
            </div>
            {publicMissingText && (
              <p className="mt-2.5 text-[12px] text-pending-text">
                Add postmortem text below before saving it as public.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <MicroLabel className="block">Root cause</MicroLabel>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  Short summary shown on the public incident timeline when filled in.
                </p>
              </div>
              <span className="font-mono text-[10.5px] text-muted-foreground">
                {rootCause.length}/{ROOT_CAUSE_MAX}
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <Label htmlFor="postmortem-root-cause" className="sr-only">
              Root cause
            </Label>
            <Input
              id="postmortem-root-cause"
              value={rootCause}
              maxLength={ROOT_CAUSE_MAX}
              disabled={!canWrite}
              onChange={(e) => setRootCause(e.target.value)}
              placeholder="e.g. Database connection pool exhausted after deploy 482"
              className="h-9 text-[13.5px]"
            />
          </CardContent>
        </Card>

        <Card className="overflow-visible">
          <CardHeader className="border-b border-border pb-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <MicroLabel className="block">Postmortem</MicroLabel>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  Markdown supported — headings, lists, bold/italic, code and http(s)/mailto
                  links. Raw HTML is escaped.
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-0.5">
                {(
                  [
                    { mode: "split" as const, label: "Split view", icon: Columns2 },
                    { mode: "write" as const, label: "Write only", icon: PencilLine },
                    { mode: "preview" as const, label: "Preview only", icon: Eye },
                  ] as const
                ).map(({ mode, label, icon: Icon }) => (
                  <button
                    key={mode}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={viewMode === mode}
                    onClick={() => setViewMode(mode)}
                    className={cn(
                      "inline-flex size-7 items-center justify-center rounded-md transition-colors",
                      viewMode === mode
                        ? "bg-background text-foreground shadow-xs ring-1 ring-border"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div
              className={cn(
                "grid",
                viewMode === "split" ? "gap-0 lg:grid-cols-2 lg:divide-x lg:divide-border" : "",
              )}
            >
              {showEditor && (
                <div className="flex min-w-0 flex-col">
                  <div className="flex flex-wrap items-center gap-0.5 border-b border-border bg-muted/20 px-2 py-1.5">
                    {toolbar.map(({ kind, label, icon: Icon }) => (
                      <button
                        key={kind}
                        type="button"
                        title={label}
                        aria-label={label}
                        disabled={!canWrite}
                        onClick={() => applyFormat(kind)}
                        className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                      >
                        <Icon className="size-3.5" aria-hidden="true" />
                      </button>
                    ))}
                    <span className="ml-auto pr-1 font-mono text-[10.5px] text-muted-foreground">
                      {postmortem.length}/{POSTMORTEM_MAX}
                    </span>
                  </div>
                  <Label htmlFor="postmortem-body" className="sr-only">
                    Postmortem markdown
                  </Label>
                  <textarea
                    id="postmortem-body"
                    ref={textareaRef}
                    value={postmortem}
                    maxLength={POSTMORTEM_MAX}
                    disabled={!canWrite}
                    onChange={(e) => setPostmortem(e.target.value)}
                    placeholder={"## What happened\n\nDescribe the impact and timeline…\n\n## Follow-up\n\n- Action item"}
                    className="min-h-[360px] w-full flex-1 resize-y rounded-b-xl bg-background px-4 py-3 font-mono text-[12.5px] leading-relaxed outline-none placeholder:text-muted-foreground/70 disabled:opacity-70 lg:min-h-[460px] lg:rounded-bl-xl lg:rounded-br-none"
                  />
                </div>
              )}
              {showPreview && (
                <div className="flex min-w-0 flex-col">
                  <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2">
                    <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                      Preview
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {saved.visibility === "public" || visibility === "public"
                        ? "Public rendering"
                        : "Private preview"}
                    </span>
                  </div>
                  <div className="min-h-[260px] flex-1 overflow-auto px-4 py-3 lg:min-h-[460px]">
                    {postmortem.trim() ? (
                      <div className="md-preview">
                        <MarkdownLite source={postmortem} />
                      </div>
                    ) : (
                      <p className="text-[12.5px] text-muted-foreground">
                        Nothing to preview yet — start writing on the left.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-down/30 bg-down/10 px-3.5 py-2.5 text-[12.5px] text-down-text"
          >
            {error}
          </p>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <span
            className={cn(
              "text-[12px]",
              dirty ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {dirty ? (
              "Unsaved changes"
            ) : saved.visibility === "public" ? (
              <span className="inline-flex items-center gap-1.5 text-up-text">
                <Globe className="size-3.5" aria-hidden="true" />
                Public postmortem — linked from status pages
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Lock className="size-3.5" aria-hidden="true" />
                Private postmortem — dashboard only
              </span>
            )}
          </span>
          <span className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/monitors/${monitor.id}`}>Cancel</Link>
            </Button>
            <Button size="sm" disabled={!canWrite || busy || !dirty} onClick={() => void save()}>
              {busy ? "Saving…" : "Save postmortem"}
            </Button>
          </span>
        </div>
      </div>
    </div>
  );
}
