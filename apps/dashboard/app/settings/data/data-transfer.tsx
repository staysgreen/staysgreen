"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  Download,
  FileDown,
  FileJson,
  FileUp,
  Loader2,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Label,
} from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";

/** Mirrors WORKSPACE_CONFIG_MAX_BYTES in apps/api/src/config-transfer.ts. */
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

interface ConfigIssue {
  path: string;
  message: string;
}

interface SectionCounts {
  created: number;
  updated: number;
  skipped: number;
}

interface ImportSummary {
  settings: { updated: boolean };
  monitors: SectionCounts;
  channels: SectionCounts;
  monitorChannels: SectionCounts;
  statusPages: SectionCounts;
  maintenanceWindows: SectionCounts;
  /** Present on newer API responses (older responses omit it). */
  incidentTemplates?: SectionCounts;
  totals: { created: number; updated: number; skipped: number };
}

interface ImportOutcome {
  dryRun: boolean;
  ok: boolean;
  summary: ImportSummary | null;
  warnings: ConfigIssue[];
  errors: ConfigIssue[];
}

function isIssue(value: unknown): value is ConfigIssue {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as { message?: unknown }).message === "string"
  );
}

function issueList(value: unknown): ConfigIssue[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isIssue).map((issue) => ({
    path: typeof issue.path === "string" ? issue.path : "",
    message: issue.message,
  }));
}

function isSummary(value: unknown): value is ImportSummary {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    "totals" in (value as Record<string, unknown>) &&
    "monitors" in (value as Record<string, unknown>)
  );
}

function errorMessageFor(status: number, body: unknown): string {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const code = typeof record.error === "string" ? record.error : null;
  if (code === "payload_too_large") {
    const maxBytes = typeof record.maxBytes === "number" ? record.maxBytes : MAX_IMPORT_BYTES;
    const mb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
    return `The configuration is too large (maximum ${mb} MB).`;
  }
  if (code === "invalid_json") return "The request body is not valid JSON.";
  if (code === "import_conflict") {
    return "The import conflicts with another recent change. Preview again and retry.";
  }
  if (code === "import_failed") {
    return "The import could not be applied. No changes were saved.";
  }
  if (code === "forbidden" || status === 403) {
    return "You need workspace owner or admin access to import configuration.";
  }
  if (status === 401) return "Your session expired. Sign in again.";
  if (status === 400 || status === 422) return "The configuration has validation errors.";
  return "Import failed. Please try again.";
}

function toOutcome(body: unknown, status: number, dryRun: boolean): ImportOutcome {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const errors = issueList(record.errors);
  const warnings = issueList(record.warnings);
  const summary = isSummary(record.summary) ? record.summary : null;
  if (typeof record.ok === "boolean") {
    return {
      dryRun: typeof record.dryRun === "boolean" ? record.dryRun : dryRun,
      ok: record.ok,
      summary,
      warnings,
      errors,
    };
  }
  if (errors.length > 0) {
    return { dryRun, ok: false, summary, warnings, errors };
  }
  return {
    dryRun,
    ok: false,
    summary,
    warnings,
    errors: [{ path: "", message: errorMessageFor(status, body) }],
  };
}

function countsText(counts: SectionCounts): string {
  const parts: string[] = [];
  if (counts.created > 0) parts.push(`${counts.created} created`);
  if (counts.updated > 0) parts.push(`${counts.updated} updated`);
  if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`);
  return parts.length > 0 ? parts.join(" · ") : "No changes";
}

function SummaryItem({
  label,
  counts,
  value,
}: {
  label: string;
  counts?: SectionCounts;
  value?: string;
}) {
  return (
    <div className="min-w-0 rounded-md border border-border bg-card px-2.5 py-2">
      <dt className="text-[11.5px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-[12.5px] font-medium">{value ?? countsText(counts!)}</dd>
    </div>
  );
}

function ImportSummaryBlock({
  summary,
  heading = "Summary",
}: {
  summary: ImportSummary;
  heading?: string;
}) {
  const totals = summary.totals;
  return (
    <div className="space-y-2" data-testid="import-summary">
      <p className="text-[12.5px] font-medium">
        {heading}{" "}
        <span className="font-normal text-muted-foreground">
          · {totals.created} created · {totals.updated} updated · {totals.skipped} skipped
        </span>
      </p>
      <dl className="grid gap-2 sm:grid-cols-2">
        <SummaryItem
          label="Workspace settings"
          value={summary.settings.updated ? "Updated" : "No changes"}
        />
        <SummaryItem label="Monitors" counts={summary.monitors} />
        <SummaryItem label="Notification channels" counts={summary.channels} />
        <SummaryItem label="Monitor–channel links" counts={summary.monitorChannels} />
        <SummaryItem label="Status pages" counts={summary.statusPages} />
        <SummaryItem label="Maintenance windows" counts={summary.maintenanceWindows} />
        {summary.incidentTemplates && (
          <SummaryItem label="Incident templates" counts={summary.incidentTemplates} />
        )}
      </dl>
    </div>
  );
}

function IssueBox({
  title,
  tone,
  issues,
  testId,
}: {
  title: string;
  tone: "error" | "warning";
  issues: ConfigIssue[];
  testId?: string;
}) {
  const toneClass = tone === "error" ? "text-down-text" : "text-pending-text";
  const Icon = tone === "error" ? XCircle : AlertTriangle;
  return (
    <div
      className="flex items-start gap-2 rounded-lg border border-border bg-card px-3 py-2.5"
      role={tone === "error" ? "alert" : "status"}
      data-testid={testId}
    >
      <Icon className={`mt-0.5 size-3.5 shrink-0 ${toneClass}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className={`text-[12.5px] font-medium ${toneClass}`}>
          {title} <span className="font-normal text-muted-foreground">({issues.length})</span>
        </p>
        <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-1 text-[12px]">
          {issues.map((issue, index) => (
            <li key={`${issue.path}-${index}`} className="min-w-0 leading-relaxed break-words">
              {issue.path && (
                <code className="mr-1.5 rounded bg-muted px-1 py-0.5 font-mono text-[11px] break-all text-foreground">
                  {issue.path}
                </code>
              )}
              <span className="text-muted-foreground">{issue.message}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Settings → Import & export: workspace config download and previewed import. */
export function DataTransfer() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);

  // ---- export ----
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportInfo, setExportInfo] = useState<string | null>(null);

  // ---- import ----
  const [raw, setRaw] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<ImportOutcome | null>(null);
  const [applyResult, setApplyResult] = useState<ImportOutcome | null>(null);

  const busy = previewing || applying;

  async function exportConfig() {
    setExporting(true);
    setExportError(null);
    setExportInfo(null);
    try {
      const res = await fetch(
        `/api/workspace-config/export${includeSecrets ? "?includeSecrets=true" : ""}`,
      );
      if (!res.ok) {
        let message = "Export failed. Please try again.";
        if (res.status === 403) {
          message = "You need workspace owner or admin access to export configuration.";
        } else if (res.status === 401) {
          message = "Your session expired. Sign in again.";
        }
        setExportError(message);
        toast.error(message);
        return;
      }
      const disposition = res.headers.get("content-disposition") ?? "";
      const match = /filename="?([^";]+)"?/.exec(disposition);
      const filename = match?.[1] ?? "workspace-config.json";
      const blob = await res.blob();
      const text = await blob.text();

      let summary = "";
      try {
        const parsed = JSON.parse(text) as {
          monitors?: unknown[];
          notificationChannels?: unknown[];
          statusPages?: unknown[];
          maintenanceWindows?: unknown[];
          incidentTemplates?: unknown[];
        };
        summary = [
          `${parsed.monitors?.length ?? 0} monitor(s)`,
          `${parsed.notificationChannels?.length ?? 0} channel(s)`,
          `${parsed.statusPages?.length ?? 0} status page(s)`,
          `${parsed.maintenanceWindows?.length ?? 0} maintenance window(s)`,
          `${parsed.incidentTemplates?.length ?? 0} incident template(s)`,
        ].join(", ");
      } catch {
        // The API always returns valid JSON; keep the download working regardless.
      }

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.rel = "noopener";
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      // Revoking synchronously can cancel the download before it starts in some browsers.
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      setExportInfo(
        summary
          ? `Exported ${summary}${includeSecrets ? " — including secrets." : " — secrets redacted."}`
          : "Export downloaded.",
      );
      toast.success("Workspace configuration exported.");
    } catch {
      const message = "Export failed. Check your connection and try again.";
      setExportError(message);
      toast.error(message);
    } finally {
      setExporting(false);
    }
  }

  function clearImportState() {
    setPreview(null);
    setApplyResult(null);
    setLocalError(null);
  }

  function resetImport() {
    clearImportState();
    setRaw("");
    setFileName(null);
    setFileError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function pickFile(file: File | undefined) {
    if (!file) return;
    clearImportState();
    setFileError(null);
    if (file.size > MAX_IMPORT_BYTES) {
      setFileName(file.name);
      setRaw("");
      setFileError("This file is larger than 2 MB, the maximum import size.");
      return;
    }
    try {
      const text = await file.text();
      setFileName(file.name);
      setRaw(text);
    } catch {
      setFileError("Could not read the selected file.");
    }
  }

  async function previewImport() {
    clearImportState();
    const trimmed = raw.trim();
    if (!trimmed) {
      setLocalError("Paste a configuration JSON document or choose a file first.");
      return;
    }
    if (new TextEncoder().encode(trimmed).byteLength > MAX_IMPORT_BYTES) {
      setLocalError("The configuration is too large (maximum 2 MB).");
      return;
    }
    try {
      JSON.parse(trimmed);
    } catch (err) {
      setLocalError(
        `Not valid JSON: ${err instanceof Error ? err.message : "parse error"}`,
      );
      return;
    }

    setPreviewing(true);
    try {
      const res = await fetch("/api/workspace-config/import?dryRun=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: trimmed,
      });
      const body = await res.json().catch(() => null);
      if (res.status === 401) {
        setLocalError("Your session expired. Sign in again.");
        return;
      }
      if (res.status === 403) {
        setLocalError("You need workspace owner or admin access to import configuration.");
        return;
      }
      setPreview(toOutcome(body, res.status, true));
    } catch {
      setLocalError("Preview failed. Check your connection and try again.");
    } finally {
      setPreviewing(false);
    }
  }

  async function applyImport() {
    if (!preview || !preview.ok) return;
    setApplying(true);
    setLocalError(null);
    try {
      const res = await fetch("/api/workspace-config/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: raw.trim(),
      });
      const body = await res.json().catch(() => null);
      if (res.status === 401) {
        setLocalError("Your session expired. Sign in again.");
        return;
      }
      if (res.status === 403) {
        setLocalError("You need workspace owner or admin access to import configuration.");
        return;
      }
      const outcome = toOutcome(body, res.status, false);
      if (res.ok && outcome.ok) {
        setPreview(null);
        setApplyResult(outcome);
        const totals = outcome.summary?.totals;
        toast.success(
          totals
            ? `Import applied: ${totals.created} created, ${totals.updated} updated, ${totals.skipped} skipped.`
            : "Import applied.",
        );
        router.refresh();
      } else {
        setApplyResult(null);
        setPreview(outcome);
        toast.error("Import was not applied. Review the errors below.");
      }
    } catch {
      setLocalError("Import failed. Check your connection and try again.");
    } finally {
      setApplying(false);
    }
  }

  const hasChanges =
    Boolean(preview?.summary) &&
    (preview!.summary!.totals.created > 0 || preview!.summary!.totals.updated > 0);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground">
              <FileDown className="size-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <CardTitle className="text-[15px]">Export configuration</CardTitle>
              <CardDescription className="mt-1 text-[12.5px]">
                Download workspace settings, monitors, notification channels,
                assignments, status pages and maintenance windows as a versioned
                JSON file. Runtime data (checks, incidents, activity, subscribers)
                is never included.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="rounded-lg border border-border bg-muted/20 px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground">
            Includes retention and digest settings, monitor configuration,
            channel definitions and monitor links, status-page branding, groups
            and component ordering, and maintenance windows.
          </p>

          <div className="flex items-start gap-2.5">
            <Checkbox
              id="include-secrets"
              checked={includeSecrets}
              onCheckedChange={(value) => {
                setIncludeSecrets(value === true);
                setExportInfo(null);
                setExportError(null);
              }}
              disabled={exporting}
              data-testid="include-secrets"
            />
            <div className="min-w-0">
              <Label htmlFor="include-secrets" className="text-[13px] font-medium">
                Include secrets and credentials
              </Label>
              <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
                Webhook URLs, channel secrets, push tokens and sensitive HTTP
                headers/bodies. Required to migrate webhook channels between
                instances; the export is recorded in the activity feed.
              </p>
            </div>
          </div>

          {includeSecrets && (
            <div
              className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[12px] text-pending-text"
              role="note"
              data-testid="secrets-warning"
            >
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>
                The downloaded file will contain live credentials. Store it
                privately, delete it after migrating, and never commit it to
                source control.
              </span>
            </div>
          )}

          {exportError && (
            <div
              className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[12px] text-down-text"
              role="alert"
            >
              <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{exportError}</span>
            </div>
          )}
          {exportInfo && (
            <p className="text-[12px] text-muted-foreground" role="status" data-testid="export-result">
              {exportInfo}
            </p>
          )}

          <div>
            <Button
              type="button"
              onClick={() => void exportConfig()}
              disabled={exporting}
              data-testid="export-config"
              className="w-full sm:w-auto"
            >
              {exporting ? (
                <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />
              ) : (
                <Download data-icon="inline-start" aria-hidden="true" />
              )}
              {exporting ? "Preparing export…" : "Download export"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground">
              <FileUp className="size-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <CardTitle className="text-[15px]">Import configuration</CardTitle>
              <CardDescription className="mt-1 text-[12.5px]">
                Upload or paste an export, preview the changes, then confirm.
                Existing items are matched by name or slug: monitors and channels
                are skipped, status pages and maintenance windows are updated
                when they differ, and duplicates are not created.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                id="config-file"
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={(event) => void pickFile(event.target.files?.[0])}
                disabled={busy}
                data-testid="import-file"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                data-testid="choose-import-file"
              >
                <FileJson data-icon="inline-start" aria-hidden="true" />
                Choose file
              </Button>
              {fileName ? (
                <span className="min-w-0 max-w-full truncate text-[12.5px] text-muted-foreground">
                  {fileName}
                </span>
              ) : (
                <span className="text-[12px] text-muted-foreground">
                  JSON export file, up to 2 MB
                </span>
              )}
            </div>
            {fileError && (
              <p className="text-[12px] text-down-text" role="alert">
                {fileError}
              </p>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="import-json" className="text-[12.5px] text-muted-foreground">
                or paste configuration JSON
              </Label>
              <textarea
                id="import-json"
                value={raw}
                onChange={(event) => {
                  setRaw(event.target.value);
                  clearImportState();
                }}
                rows={7}
                spellCheck={false}
                placeholder='{"version": 1, "workspace": { ... }, "monitors": [ ... ]}'
                className="max-h-[320px] min-h-[140px] w-full resize-y rounded-lg border border-input bg-transparent p-2.5 font-mono text-[12px] leading-relaxed transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive"
                disabled={busy}
                aria-invalid={localError ? true : undefined}
                aria-describedby="import-json-help"
                data-testid="import-json"
              />
              <p id="import-json-help" className="text-[12px] text-muted-foreground">
                Nothing is written until you preview the file and confirm the
                import.
              </p>
            </div>
          </div>

          {localError && (
            <div
              className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[12px] text-down-text"
              role="alert"
              data-testid="import-local-error"
            >
              <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{localError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void previewImport()}
              disabled={busy || !raw.trim()}
              data-testid="preview-import"
            >
              {previewing ? (
                <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />
              ) : (
                <ArrowDownUp data-icon="inline-start" aria-hidden="true" />
              )}
              {previewing ? "Checking…" : "Preview import"}
            </Button>
          </div>

          {applyResult ? (
            <div
              className="space-y-3 rounded-lg border border-border bg-muted/10 p-3"
              data-testid="import-result"
              role="status"
            >
              <div className="flex items-start gap-2">
                <CheckCircle2
                  className="mt-0.5 size-4 shrink-0 text-up-text"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <h3 className="text-[13px] font-medium text-up-text">Import complete</h3>
                  <p className="mt-0.5 text-[12px] text-muted-foreground">
                    {applyResult.summary
                      ? `Totals: ${applyResult.summary.totals.created} created · ${applyResult.summary.totals.updated} updated · ${applyResult.summary.totals.skipped} skipped`
                      : "The configuration was applied to this workspace."}
                  </p>
                </div>
              </div>
              {applyResult.warnings.length > 0 && (
                <IssueBox
                  title="Warnings"
                  tone="warning"
                  issues={applyResult.warnings}
                  testId="import-warnings"
                />
              )}
              {applyResult.summary && <ImportSummaryBlock summary={applyResult.summary} />}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={resetImport}
                data-testid="import-another"
              >
                Import another file
              </Button>
            </div>
          ) : preview ? (
            <div
              className="space-y-3 rounded-lg border border-border bg-muted/10 p-3"
              data-testid="import-preview"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13px] font-medium">Preview</h3>
                {preview.dryRun && (
                  <span className="text-[11.5px] text-muted-foreground">
                    Nothing has been written yet
                  </span>
                )}
              </div>

              {preview.errors.length > 0 && (
                <IssueBox
                  title="Import blocked"
                  tone="error"
                  issues={preview.errors}
                  testId="import-errors"
                />
              )}
              {preview.warnings.length > 0 && (
                <IssueBox
                  title="Warnings"
                  tone="warning"
                  issues={preview.warnings}
                  testId="import-warnings"
                />
              )}
              {preview.summary && (
                <ImportSummaryBlock
                  summary={preview.summary}
                  heading={preview.ok ? "Summary" : "Planned changes (not applied)"}
                />
              )}

              {preview.ok && preview.summary && (
                <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[12px] text-muted-foreground">
                    {hasChanges
                      ? "Apply writes all changes in a single transaction."
                      : "No workspace changes to apply."}
                  </p>
                  {hasChanges && (
                    <ConfirmAction
                      trigger={
                        <Button
                          type="button"
                          size="sm"
                          disabled={applying}
                          data-testid="apply-import"
                        >
                          {applying ? "Applying…" : "Apply import"}
                        </Button>
                      }
                      title="Apply configuration import?"
                      description={`This will create ${preview.summary.totals.created}, update ${preview.summary.totals.updated} and skip ${preview.summary.totals.skipped} item(s) in the current workspace.`}
                      confirmLabel="Apply import"
                      destructive={false}
                      onConfirm={applyImport}
                    />
                  )}
                </div>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
