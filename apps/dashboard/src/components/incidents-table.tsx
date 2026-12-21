"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { toast } from "sonner";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@staysgreen/ui";
import type { Incident, IncidentUpdate } from "@/lib/api";

const NOTES_MAX = 5000;
const UPDATE_MAX = 2000;

const UPDATE_STATUSES = ["investigating", "identified", "monitoring", "resolved"] as const;
type UpdateStatus = (typeof UPDATE_STATUSES)[number];

const UPDATE_STATUS_LABELS: Record<UpdateStatus, string> = {
  investigating: "Investigating",
  identified: "Identified",
  monitoring: "Monitoring",
  resolved: "Resolved",
};

const UPDATE_STATUS_CHIP: Record<UpdateStatus, string> = {
  investigating: "border-down/30 bg-down/10 text-down-text",
  identified: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  monitoring: "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400",
  resolved: "border-up/30 bg-up/10 text-up-text",
};

function UpdateChip({ status }: { status: UpdateStatus }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium tracking-wide uppercase ${UPDATE_STATUS_CHIP[status]}`}
    >
      {UPDATE_STATUS_LABELS[status]}
    </span>
  );
}

function byLabel(incident: Incident): string {
  return incident.acknowledgedByName ?? incident.acknowledgedBy ?? "—";
}

/** Incidents table with acknowledge + inline notes editing + incident timeline (client-side). */
export default function IncidentsTable({
  monitorId,
  incidents: initial,
}: {
  monitorId: string;
  incidents: Incident[];
}) {
  const router = useRouter();
  const [incidents, setIncidents] = useState(initial);
  // server re-renders (router.refresh after a mutation) are authoritative
  useEffect(() => setIncidents(initial), [initial]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notesFor, setNotesFor] = useState<Incident | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);

  // incident timeline state (lazy-loaded on first expand, optimistic posting)
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [updatesByIncident, setUpdatesByIncident] = useState<Record<string, IncidentUpdate[]>>({});
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [postStatus, setPostStatus] = useState<UpdateStatus>("investigating");
  const [postMessage, setPostMessage] = useState("");
  const [postBusy, setPostBusy] = useState(false);

  async function acknowledge(incident: Incident) {
    setError(null);
    // optimistic: show the ack immediately, revert on failure
    const prev = incidents;
    setIncidents((all) =>
      all.map((i) =>
        i.id === incident.id
          ? { ...i, acknowledgedAt: i.acknowledgedAt ?? new Date().toISOString(), acknowledgedByName: i.acknowledgedByName ?? "you" }
          : i,
      ),
    );
    setBusyId(incident.id);
    const res = await fetch(`/api/monitors/${monitorId}/incidents/${incident.id}/acknowledge`, {
      method: "POST",
    });
    setBusyId(null);
    if (!res.ok) {
      setIncidents(prev);
      const detail = res.status === 403 ? "You don't have permission to acknowledge." : `Acknowledge failed (${res.status}).`;
      setError(detail);
      return;
    }
    router.refresh();
  }

  function openNotes(incident: Incident) {
    setError(null);
    setNotesError(null);
    setNotesFor(incident);
    setNotesDraft(incident.notes ?? "");
  }

  async function saveNotes() {
    if (!notesFor) return;
    setNotesError(null);
    const prev = incidents;
    const notes = notesDraft.trim() === "" ? null : notesDraft.trim();
    // optimistic: apply the draft immediately, revert on failure
    setIncidents((all) => all.map((i) => (i.id === notesFor.id ? { ...i, notes } : i)));
    setNotesBusy(true);
    const res = await fetch(`/api/monitors/${monitorId}/incidents/${notesFor.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notes }),
    });
    setNotesBusy(false);
    if (!res.ok) {
      setIncidents(prev);
      const detail =
        res.status === 403
          ? "You don't have permission to edit notes."
          : res.status === 400
            ? "Notes are too long (max 5000 chars)."
            : `Saving notes failed (${res.status}).`;
      setNotesError(detail);
      return;
    }
    setNotesFor(null);
    router.refresh();
  }

  async function toggleTimeline(incident: Incident) {
    const next = expandedId === incident.id ? null : incident.id;
    setExpandedId(next);
    if (next) setPostMessage("");
    if (!next || updatesByIncident[incident.id]) return;
    setTimelineLoading(true);
    const res = await fetch(`/api/monitors/${monitorId}/incidents/${incident.id}/updates`);
    setTimelineLoading(false);
    if (res.ok) {
      const data = (await res.json()) as IncidentUpdate[];
      setUpdatesByIncident((all) => ({ ...all, [incident.id]: data }));
    } else {
      setUpdatesByIncident((all) => ({ ...all, [incident.id]: [] }));
      toast.error(`Loading timeline failed (${res.status}).`);
    }
  }

  async function postUpdate(incident: Incident) {
    const message = postMessage.trim();
    if (!message) return;
    setPostBusy(true);
    const tempId = `temp-${Date.now()}`;
    // optimistic: prepend immediately, swap for the server row on success
    const prev = updatesByIncident[incident.id] ?? [];
    const optimistic: IncidentUpdate = {
      id: tempId,
      incidentId: incident.id,
      userId: null,
      authorName: "you",
      status: postStatus,
      message,
      createdAt: new Date().toISOString(),
    };
    setUpdatesByIncident((all) => ({ ...all, [incident.id]: [optimistic, ...prev] }));
    setPostMessage("");
    const res = await fetch(`/api/monitors/${monitorId}/incidents/${incident.id}/updates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: postStatus, message }),
    });
    setPostBusy(false);
    if (!res.ok) {
      setUpdatesByIncident((all) => ({ ...all, [incident.id]: prev }));
      setPostMessage(message);
      toast.error(
        res.status === 403
          ? "You don't have permission to post updates."
          : `Posting update failed (${res.status}).`,
      );
      return;
    }
    const saved = (await res.json()) as IncidentUpdate;
    setUpdatesByIncident((all) => ({
      ...all,
      [incident.id]: (all[incident.id] ?? []).map((u) => (u.id === tempId ? saved : u)),
    }));
    toast.success("Update posted.");
    router.refresh();
  }

  return (
    <div>
      {error && (
        <p role="alert" className="border-b border-border bg-down/10 px-4 py-2 text-[12.5px] text-down-text">
          {error}
        </p>
      )}
      {incidents.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">No incidents.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-8 pl-4">
                <span className="sr-only">Timeline</span>
              </TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Resolved</TableHead>
              <TableHead>Message</TableHead>
              <TableHead>Acknowledged</TableHead>
              <TableHead className="pr-4 text-right">Notes</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {incidents.map((i) => {
              const acknowledged = i.acknowledgedAt !== null;
              const expanded = expandedId === i.id;
              const updates = updatesByIncident[i.id];
              return (
                <Fragment key={i.id}>
                  <TableRow aria-expanded={expanded}>
                    <TableCell className="py-2 pl-4">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={`incident-timeline-${i.id}`}
                        onClick={() => toggleTimeline(i)}
                        className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        {expanded ? (
                          <ChevronDownIcon className="size-4" aria-hidden="true" />
                        ) : (
                          <ChevronRightIcon className="size-4" aria-hidden="true" />
                        )}
                        <span className="sr-only">Toggle incident timeline</span>
                      </button>
                    </TableCell>
                    <TableCell suppressHydrationWarning className="py-2 font-mono text-[12.5px] text-muted-foreground">
                      {new Date(i.startedAt).toLocaleString()}
                    </TableCell>
                    <TableCell suppressHydrationWarning className="py-2 font-mono text-[12.5px] text-muted-foreground">
                      {i.resolvedAt ? new Date(i.resolvedAt).toLocaleString() : <span className="text-down-text">open</span>}
                    </TableCell>
                    <TableCell className="py-2 text-[12.5px] text-muted-foreground">
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {i.kind === "performance" && (
                          <span className="inline-flex shrink-0 items-center rounded-full border border-degraded/30 bg-degraded/10 px-2 py-0.5 text-[10.5px] font-medium tracking-wide text-degraded-text uppercase">
                            performance
                          </span>
                        )}
                        <span>{i.message ?? "-"}</span>
                      </span>
                    </TableCell>
                    <TableCell className="py-2 text-[12.5px]">
                      {acknowledged ? (
                        <span className="inline-flex items-center gap-1.5 text-up-text">
                          <span aria-hidden="true" className="size-1.5 rounded-full bg-up" />
                          <span>
                            {byLabel(i)}
                            <span suppressHydrationWarning className="ml-1.5 font-mono text-[11.5px] text-muted-foreground">
                              {new Date(i.acknowledgedAt!).toLocaleString()}
                            </span>
                          </span>
                        </span>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busyId === i.id}
                          onClick={() => acknowledge(i)}
                        >
                          {busyId === i.id ? "…" : "Acknowledge"}
                        </Button>
                      )}
                    </TableCell>
                    <TableCell className="py-2 pr-4 text-right text-[12.5px] text-muted-foreground">
                      <span className="inline-flex items-center gap-2">
                        {i.notes && (
                          <span title={i.notes} className="max-w-40 truncate font-mono text-[11.5px]">
                            {i.notes}
                          </span>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => openNotes(i)}>
                          {i.notes ? "Edit" : "Add"}
                        </Button>
                      </span>
                    </TableCell>
                  </TableRow>
                  {expanded && (
                    <TableRow key={`${i.id}-timeline`} className="hover:bg-transparent">
                      <TableCell id={`incident-timeline-${i.id}`} colSpan={6} className="bg-muted/30 px-4 py-3">
                        <div className="flex flex-col gap-3">
                          <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                            Incident timeline
                          </p>
                          {timelineLoading && !updates ? (
                            <p className="text-[12.5px] text-muted-foreground">Loading updates…</p>
                          ) : !updates || updates.length === 0 ? (
                            <p className="text-[12.5px] text-muted-foreground">No updates yet.</p>
                          ) : (
                            <ol className="flex flex-col gap-2.5 border-l border-border pl-3">
                              {updates.map((u) => (
                                <li key={u.id} className="relative flex flex-col gap-0.5">
                                  <span
                                    aria-hidden="true"
                                    className="absolute top-1.5 -left-[15.5px] size-2 rounded-full bg-muted-foreground/40"
                                  />
                                  <div className="flex flex-wrap items-center gap-2">
                                    <UpdateChip status={u.status} />
                                    <span suppressHydrationWarning className="font-mono text-[11.5px] text-muted-foreground">
                                      {new Date(u.createdAt).toLocaleString()}
                                    </span>
                                    <span className="text-[11.5px] text-muted-foreground">
                                      · {u.authorName ?? (u.userId ? "—" : "System")}
                                    </span>
                                  </div>
                                  <p className="text-[13px] whitespace-pre-wrap">{u.message}</p>
                                </li>
                              ))}
                            </ol>
                          )}
                          <form
                            className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-start"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void postUpdate(i);
                            }}
                          >
                            <Select
                              value={postStatus}
                              onValueChange={(v) => setPostStatus(v as UpdateStatus)}
                            >
                              <SelectTrigger className="w-full shrink-0 sm:w-40">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {UPDATE_STATUSES.map((s) => (
                                  <SelectItem key={s} value={s}>
                                    {UPDATE_STATUS_LABELS[s]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <textarea
                              value={postMessage}
                              maxLength={UPDATE_MAX}
                              rows={2}
                              onChange={(e) => setPostMessage(e.target.value)}
                              className="w-full flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
                              placeholder="What's the current status? Share the details with your users…"
                            />
                            <Button type="submit" disabled={postBusy || postMessage.trim() === ""}>
                              {postBusy ? "Posting…" : "Post update"}
                            </Button>
                          </form>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      )}

      <Dialog
        open={notesFor !== null}
        onOpenChange={(open) => {
          if (!open) setNotesFor(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Incident notes</DialogTitle>
            <DialogDescription>
              {notesFor?.message ?? "Operator notes — visible to the whole team and kept in the incident history."}
            </DialogDescription>
          </DialogHeader>
          <textarea
            value={notesDraft}
            maxLength={NOTES_MAX}
            onChange={(e) => setNotesDraft(e.target.value)}
            rows={5}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
            placeholder="What did you find? What was done?"
          />
          {notesError && (
            <p role="alert" className="text-[12.5px] text-down-text">
              {notesError}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setNotesFor(null)} disabled={notesBusy}>
              Cancel
            </Button>
            <Button onClick={saveNotes} disabled={notesBusy}>
              {notesBusy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
