"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  MicroLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@staysgreen/ui";
import type {
  IncidentTemplate,
  IncidentUpdateStatus,
  StarterIncidentTemplate,
} from "@/lib/api";

const STATUSES: IncidentUpdateStatus[] = ["investigating", "identified", "monitoring", "resolved"];
const STATUS_LABELS: Record<IncidentUpdateStatus, string> = {
  investigating: "Investigating",
  identified: "Identified",
  monitoring: "Monitoring",
  resolved: "Resolved",
};
const STATUS_CHIP: Record<IncidentUpdateStatus, string> = {
  investigating: "border-down/30 bg-down/10 text-down-text",
  identified: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  monitoring: "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400",
  resolved: "border-up/30 bg-up/10 text-up-text",
};
const MESSAGE_MAX = 2000;

function StatusChip({ status }: { status: IncidentUpdateStatus }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium tracking-wide uppercase ${STATUS_CHIP[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

type DialogState =
  | { open: false }
  | { open: true; mode: "create" }
  | { open: true; mode: "edit"; template: IncidentTemplate };

export function TemplatesManager({
  initialTemplates,
  suggestions,
  canWrite,
  loadError = null,
}: {
  initialTemplates: IncidentTemplate[];
  suggestions: StarterIncidentTemplate[];
  canWrite: boolean;
  loadError?: string | null;
}) {
  const router = useRouter();
  const [templates, setTemplates] = useState<IncidentTemplate[]>(initialTemplates);
  const [dialog, setDialog] = useState<DialogState>({ open: false });
  const [name, setName] = useState("");
  const [defaultStatus, setDefaultStatus] = useState<IncidentUpdateStatus>("investigating");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [addingStarter, setAddingStarter] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  function openCreate() {
    setName("");
    setDefaultStatus("investigating");
    setMessage("");
    setFormError(null);
    setDialog({ open: true, mode: "create" });
  }

  function openEdit(template: IncidentTemplate) {
    setName(template.name);
    setDefaultStatus(template.defaultStatus);
    setMessage(template.message);
    setFormError(null);
    setDialog({ open: true, mode: "edit", template });
  }

  function errorMessage(status: number, code: string | undefined): string {
    if (status === 403) return "You don't have permission to edit incident templates.";
    if (code === "name_taken") return "A template with that name already exists. Choose a different name.";
    if (status === 400) return "Check the template fields and try again.";
    return `Request failed (${status}).`;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!dialog.open) return;
    const trimmedName = name.trim();
    const trimmedMessage = message.trim();
    if (!trimmedName || !trimmedMessage) {
      setFormError("Name and message are required.");
      return;
    }
    setBusy(true);
    setFormError(null);
    const body = { name: trimmedName, defaultStatus, message: trimmedMessage };
    const res = await fetch(
      dialog.mode === "create" ? "/api/incident-templates" : `/api/incident-templates/${dialog.template.id}`,
      {
        method: dialog.mode === "create" ? "POST" : "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    setBusy(false);
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setFormError(errorMessage(res.status, err.error));
      return;
    }
    const saved = (await res.json()) as IncidentTemplate;
    setTemplates((prev) =>
      dialog.mode === "create"
        ? [...prev, saved].sort((a, b) => a.name.localeCompare(b.name))
        : prev.map((t) => (t.id === saved.id ? saved : t)),
    );
    setDialog({ open: false });
    toast.success(dialog.mode === "create" ? "Template created." : "Template saved.");
    router.refresh();
  }

  async function addStarter(suggestion: StarterIncidentTemplate) {
    setAddingStarter(suggestion.name);
    const res = await fetch("/api/incident-templates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(suggestion),
    });
    setAddingStarter(null);
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(errorMessage(res.status, err.error));
      return;
    }
    const saved = (await res.json()) as IncidentTemplate;
    setTemplates((prev) => [...prev, saved].sort((a, b) => a.name.localeCompare(b.name)));
    toast.success(`Added "${saved.name}".`);
    router.refresh();
  }

  async function remove(template: IncidentTemplate) {
    if (!confirm(`Delete template "${template.name}"?`)) return;
    setDeletingId(template.id);
    const res = await fetch(`/api/incident-templates/${template.id}`, { method: "DELETE" });
    setDeletingId(null);
    if (!res.ok) {
      toast.error(errorMessage(res.status, undefined));
      return;
    }
    setTemplates((prev) => prev.filter((t) => t.id !== template.id));
    toast.success("Template deleted.");
    router.refresh();
  }

  const existingNames = new Set(templates.map((t) => t.name.toLowerCase()));

  return (
    <div className="space-y-4">
      {loadError && (
        <p
          role="alert"
          className="rounded-md border border-down/30 bg-down/10 px-3 py-2 text-[12.5px] text-down-text"
        >
          {loadError}
        </p>
      )}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <MicroLabel className="block">Incident update templates</MicroLabel>
            <p className="mt-1 text-[12.5px] text-muted-foreground">
              Reusable status + message wording. Pick one when posting an incident update and edit it before sending.
            </p>
          </div>
          {canWrite && (
            <Button size="sm" className="shrink-0" onClick={openCreate}>
              <Plus className="size-3.5" aria-hidden="true" />
              New template
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {!canWrite && (
            <p className="mb-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
              You have read-only access. Workspace members, admins and owners can create or edit templates.
            </p>
          )}
          {templates.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
              <p className="text-[13px] font-medium">No templates yet.</p>
              <p className="mx-auto mt-1 max-w-md text-[12.5px] text-muted-foreground">
                Add a template from scratch or start from one of the suggestions below.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {templates.map((t) => (
                <li
                  key={t.id}
                  className="rounded-lg border border-border bg-background px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip status={t.defaultStatus} />
                    <span className="min-w-0 flex-1 basis-32 truncate text-[13.5px] font-medium">
                      {t.name}
                    </span>
                    {canWrite && (
                      <span className="flex shrink-0 gap-1">
                        <Button variant="outline" size="sm" onClick={() => openEdit(t)}>
                          <Pencil className="size-3" aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={deletingId === t.id}
                          onClick={() => void remove(t)}
                        >
                          <Trash2 className="size-3" aria-hidden="true" />
                          {deletingId === t.id ? "Deleting…" : "Delete"}
                        </Button>
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-[12.5px] whitespace-pre-wrap text-muted-foreground">
                    {t.message}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-1.5">
            <Sparkles className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <MicroLabel className="block">Starter suggestions</MicroLabel>
          </div>
          <p className="text-[12.5px] text-muted-foreground">
            Common wording for a status-page update. Add one to your workspace templates and edit it freely.
          </p>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-2 sm:grid-cols-2">
            {suggestions.map((s) => {
              const added = existingNames.has(s.name.toLowerCase());
              return (
                <li
                  key={s.name}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-background px-3 py-2.5"
                >
                  <div className="flex items-center gap-2">
                    <StatusChip status={s.defaultStatus} />
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{s.name}</span>
                    {added ? (
                      <Badge variant="secondary">Added</Badge>
                    ) : canWrite ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={addingStarter === s.name}
                        onClick={() => void addStarter(s)}
                      >
                        {addingStarter === s.name ? "Adding…" : "Add"}
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-[12px] whitespace-pre-wrap text-muted-foreground">{s.message}</p>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Dialog
        open={dialog.open}
        onOpenChange={(open) => {
          if (!open) setDialog({ open: false });
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {dialog.open && dialog.mode === "edit" ? "Edit template" : "New template"}
            </DialogTitle>
            <DialogDescription>
              Templates prefill the status and message when posting an incident update; nothing is sent automatically.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={save}>
            <div className="grid gap-2">
              <Label htmlFor="tpl-name">Name</Label>
              <Input
                id="tpl-name"
                value={name}
                maxLength={100}
                required
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Investigating — database latency"
              />
            </div>
            <div className="grid gap-2">
              <Label>Default status</Label>
              <Select
                value={defaultStatus}
                onValueChange={(v) => setDefaultStatus(v as IncidentUpdateStatus)}
              >
                <SelectTrigger aria-label="Default status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="tpl-message">Message</Label>
              <textarea
                id="tpl-message"
                value={message}
                maxLength={MESSAGE_MAX}
                required
                rows={5}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
                placeholder="What users should see on the status page…"
              />
              <p className="text-right font-mono text-[11px] text-muted-foreground">
                {message.length}/{MESSAGE_MAX}
              </p>
            </div>
            {formError && (
              <p role="alert" className="text-[12.5px] text-down-text">
                {formError}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDialog({ open: false })}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : dialog.open && dialog.mode === "edit" ? "Save changes" : "Create template"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
