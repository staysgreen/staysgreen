"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { MaintenanceWindow, Monitor } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** ISO instant → value for a datetime-local input (browser-local time). */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** datetime-local value → ISO instant (UTC on the wire). */
function toIso(local: string): string {
  return new Date(local).toISOString();
}

export interface WindowDialogProps {
  mode: "create" | "edit";
  monitors: Monitor[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  window?: MaintenanceWindow;
}

/**
 * Create/edit dialog for maintenance windows.
 * monitorIds === null (unchecked "limit to monitors") = every monitor in the
 * workspace; otherwise the selected monitor list.
 */
export default function WindowDialog({
  mode,
  monitors,
  open,
  onOpenChange,
  window: win,
}: WindowDialogProps) {
  const router = useRouter();
  const [name, setName] = useState(win?.name ?? "");
  const [startsAt, setStartsAt] = useState(() => {
    const iso = win?.startsAt ?? new Date().toISOString();
    return toLocalInput(iso);
  });
  const [endsAt, setEndsAt] = useState(() => {
    const base = win?.endsAt ?? new Date(Date.now() + 60 * 60_000).toISOString();
    return toLocalInput(base);
  });
  const [recurrence, setRecurrence] = useState<"none" | "weekly">(win?.recurrence ?? "none");
  const [allMonitors, setAllMonitors] = useState(
    !win || win.monitorIds == null || win.monitorIds.length === 0,
  );
  const [selected, setSelected] = useState<string[]>(() =>
    allMonitors ? [] : (win?.monitorIds ?? []),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const monitorLabel = useMemo(
    () => new Map(monitors.map((m) => [m.id, m.name])),
    [monitors],
  );

  function toggleMonitor(id: string, checked: boolean) {
    setSelected((prev) => (checked ? [...prev, id] : prev.filter((x) => x !== id)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      name,
      startsAt: toIso(startsAt),
      endsAt: toIso(endsAt),
      recurrence,
      monitorIds: allMonitors ? null : selected,
    };
    const res = await fetch(
      mode === "create" ? "/api/maintenance-windows" : `/api/maintenance-windows/${win!.id}`,
      {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setError(
        err.error === "forbidden"
          ? "You need member or higher to manage maintenance windows."
          : "endsAt must be after startsAt and weekly windows must be shorter than 7 days.",
      );
      setBusy(false);
      return;
    }
    setBusy(false);
    onOpenChange(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {mode === "create" ? "Schedule maintenance" : "Edit maintenance window"}
          </DialogTitle>
          <DialogDescription>
            Checks keep running during a window, but no incidents open and no
            notifications fire. The public status page shows maintenance instead
            of downtime.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="mw-name">Name</Label>
            <Input
              id="mw-name"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Planned DB upgrade"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="mw-starts">Starts</Label>
              <Input
                id="mw-starts"
                required
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="mw-ends">Ends</Label>
              <Input
                id="mw-ends"
                required
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label>Repeats</Label>
            <Select value={recurrence} onValueChange={(v) => setRecurrence(v as "none" | "weekly")}>
              <SelectTrigger aria-label="Recurrence">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Once</SelectItem>
                <SelectItem value="weekly">Weekly (same time &amp; duration)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Scope</Label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={allMonitors}
                onCheckedChange={(v) => setAllMonitors(v === true)}
              />
              All monitors in this workspace
            </label>
            {!allMonitors && (
              <div className="max-h-44 overflow-y-auto rounded-md border border-border p-2">
                {monitors.length === 0 ? (
                  <p className="p-2 text-sm text-muted-foreground">No monitors yet.</p>
                ) : (
                  monitors.map((m) => (
                    <label key={m.id} className="flex items-center gap-2 p-1.5 text-sm">
                      <Checkbox
                        checked={selected.includes(m.id)}
                        onCheckedChange={(v) => toggleMonitor(m.id, v === true)}
                      />
                      {m.name}
                    </label>
                  ))
                )}
              </div>
            )}
            {!allMonitors && selected.length === 0 && monitors.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Leave empty to silence every monitor.
              </p>
            )}
          </div>
          {error && <p className="text-sm text-down-text">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : mode === "create" ? "Schedule window" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
