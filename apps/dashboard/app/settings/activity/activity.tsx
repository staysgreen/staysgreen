"use client";

import { useState } from "react";
import type { AuditLogEntry, WorkspaceMember } from "@/lib/api";
import {
  MicroLabel,
  Skeleton,
  Card,
  CardContent,
  CardHeader,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";

const PAGE_SIZE = 20;

/** Deterministic UTC formatting (SSR + client agree; hydration-safe). */
function formatWhen(iso: string): string {
  return `${iso.replace("T", " ").slice(0, 16)} UTC`;
}

/** "monitor.created" → "Monitor created", "member.role_changed" → "Member role changed". */
function humanizeAction(action: string): string {
  const words = action.split(/[._]/).filter(Boolean);
  if (words.length === 0) return action;
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

/** Coarse target kind for the Target column ("status_page" → "Status page"). */
function humanizeTarget(targetType: string | null): string {
  if (!targetType) return "—";
  return humanizeTargetWord(targetType);
}

function humanizeTargetWord(targetType: string): string {
  // "maintenance_window" reads as "Maintenance" — the long form overflows the card
  const label = targetType === "maintenance_window" ? "Maintenance" : targetType.replace(/_/g, " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Small structured extras (name, e-mail, role moves, changed fields). */
function detailsFor(entry: AuditLogEntry): string {
  const md = (entry.metadata ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof md.name === "string") parts.push(md.name);
  if (typeof md.email === "string") parts.push(md.email);
  if (typeof md.previousRole === "string" && typeof md.role === "string") {
    parts.push(`${md.previousRole} → ${md.role}`);
  } else if (typeof md.role === "string") {
    parts.push(md.role);
  }
  if (typeof md.slug === "string") parts.push(`/${md.slug}`);
  if (Array.isArray(md.changes) && md.changes.length > 0) {
    parts.push(`changed: ${(md.changes as unknown[]).map(String).join(", ")}`);
  }
  return parts.join(" · ") || "—";
}

/** Action coloring follows the status palette (up/pending/destructive). */
function actionClass(action: string): string {
  if (action.endsWith(".deleted")) return "text-down-text";
  if (action.endsWith(".created") || action.endsWith(".accepted")) return "text-up-text";
  if (action.endsWith(".paused") || action.endsWith(".revoked")) return "text-pending-text";
  return "";
}

export function Activity({
  workspaceId,
  initialLogs,
  initialHasMore,
  members,
}: {
  workspaceId: string;
  initialLogs: AuditLogEntry[];
  initialHasMore: boolean;
  members: WorkspaceMember[];
}) {
  const [logs, setLogs] = useState(initialLogs);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loading, setLoading] = useState(false);

  const actorRoleByEmail = new Map(members.map((m) => [m.email.toLowerCase(), m.role]));

  async function loadMore() {
    const last = logs[logs.length - 1];
    if (!last || loading) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/audit-logs?limit=${PAGE_SIZE}&before=${encodeURIComponent(last.createdAt)}`,
      );
      if (res.ok) {
        const page = (await res.json()) as { logs: AuditLogEntry[]; hasMore: boolean };
        setLogs((prev) => [...prev, ...page.logs]);
        setHasMore(page.hasMore);
      } else {
        setHasMore(false);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="py-0">
      <CardHeader>
        <MicroLabel className="block">Activity</MicroLabel>
      </CardHeader>
      <CardContent className="p-0" aria-busy={loading || undefined}>
        <Table aria-label="Workspace activity">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Target</TableHead>
              <TableHead className="pr-4">Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {logs.map((entry) => {
              const role = entry.actorEmail ? actorRoleByEmail.get(entry.actorEmail.toLowerCase()) : undefined;
              return (
                <TableRow key={entry.id}>
                  <TableCell
                    className="py-2 pl-4 font-mono text-[11px] whitespace-nowrap text-muted-foreground"
                    title={entry.createdAt}
                  >
                    {formatWhen(entry.createdAt)}
                  </TableCell>
                  <TableCell className="py-2 max-w-[100px] truncate text-[12.5px]">
                    <span
                      className={
                        role === "owner"
                          ? "text-up-text"
                          : role === "admin"
                            ? "text-pending-text"
                            : "text-muted-foreground"
                      }
                      title={entry.actorEmail ?? undefined}
                    >
                      {entry.actorName || entry.actorEmail || "unknown"}
                    </span>
                  </TableCell>
                  <TableCell className={`py-2 text-[12.5px] font-medium ${actionClass(entry.action)}`}>
                    {humanizeAction(entry.action)}
                  </TableCell>
                  <TableCell className="py-2 text-[12.5px] text-muted-foreground">
                    {humanizeTarget(entry.targetType)}
                  </TableCell>
                  <TableCell className="py-2 pr-4 text-[12.5px] text-muted-foreground" title={detailsFor(entry)}>
                    <span className="block max-w-[125px] truncate">{detailsFor(entry)}</span>
                  </TableCell>
                </TableRow>
              );
            })}
            {logs.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-6 pl-4 text-[12.5px] text-muted-foreground">
                  No activity yet.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {loading && (
          <>
            <Skeleton className="mx-4 mb-3 h-9" />
            <span role="status" className="sr-only">
              Loading more activity…
            </span>
          </>
        )}
        {hasMore && !loading && (
          <div className="border-t border-border px-4 py-3 text-center">
            <Button variant="outline" size="sm" onClick={loadMore}>
              Load more
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
