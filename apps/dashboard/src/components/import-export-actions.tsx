"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, Upload } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@staysgreen/ui";

interface ImportResult {
  created: number;
  failed: Array<{ index: number; error: string }>;
}

/** Lightweight client-side preview: parseable file + per-entry sanity. */
function parsePreview(raw: string): { count: number; invalid: number } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "Not valid JSON." };
  }
  const monitors =
    parsed && typeof parsed === "object" && "monitors" in parsed
      ? (parsed as { monitors?: unknown }).monitors
      : Array.isArray(parsed)
        ? parsed
        : null;
  if (!Array.isArray(monitors)) return { error: 'Expected an object with a "monitors" array (export file format).' };
  let invalid = 0;
  for (const entry of monitors) {
    const e = entry as { name?: unknown; target?: unknown; type?: unknown };
    const needsTarget = e?.type !== "push";
    if (
      !e ||
      typeof e !== "object" ||
      typeof e.name !== "string" ||
      e.name.length === 0 ||
      (needsTarget && (typeof e.target !== "string" || e.target.length === 0))
    ) {
      invalid += 1;
    }
  }
  return { count: monitors.length, invalid };
}

/**
 * Toolbar actions for bulk monitor export/import on the monitors list page.
 * Rendered server-side gated: hidden for viewer roles (import requires write
 * access; export keeps the toolbar simple for read-only members).
 */
export default function ImportExportActions() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [raw, setRaw] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const preview = raw.trim() ? parsePreview(raw) : null;
  const previewOk = preview !== null && !("error" in preview) && preview.count > 0 && preview.count <= 100;

  function openImport() {
    setRaw("");
    setFileName(null);
    setResult(null);
    setImportOpen(true);
  }

  async function exportMonitors() {
    setBusy(true);
    try {
      const res = await fetch("/api/monitors/export");
      if (!res.ok) {
        toast.error("Export failed. Please try again.");
        return;
      }
      const disposition = res.headers.get("content-disposition") ?? "";
      const match = /filename="?([^";]+)"?/.exec(disposition);
      const filename = match?.[1] ?? "monitors-export.json";
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      const body = JSON.parse(await blob.text()) as { monitors?: unknown[] };
      toast.success(`Exported ${body.monitors?.length ?? 0} monitor(s).`);
    } finally {
      setBusy(false);
    }
  }

  async function importMonitors() {
    if (!previewOk || preview === null || "error" in preview) return;
    setBusy(true);
    try {
      const parsed = JSON.parse(raw) as { monitors?: unknown[] } | unknown[];
      const monitors = Array.isArray(parsed) ? parsed : (parsed.monitors ?? []);
      const res = await fetch("/api/monitors/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ monitors }),
      });
      const body = (await res.json().catch(() => null)) as ImportResult | { error: string } | null;
      if (!res.ok) {
        const message =
          body && "error" in body
            ? body.error === "forbidden"
              ? "You don't have permission to import monitors."
              : body.error === "invalid_body"
                ? "The import payload was rejected (too many or malformed entries)."
                : "Import failed. Please try again."
            : "Import failed. Please try again.";
        toast.error(message);
        return;
      }
      const summary = body as ImportResult;
      setResult(summary);
      router.refresh();
      if (summary.failed.length === 0) {
        toast.success(`Imported ${summary.created} monitor(s).`);
      } else {
        toast.warning(`Imported ${summary.created}, failed ${summary.failed.length}.`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function pickFile(file: File | undefined) {
    if (!file) return;
    setFileName(file.name);
    setResult(null);
    setRaw(await file.text());
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => void exportMonitors()}
        data-testid="export-monitors"
      >
        <Download data-icon="inline-start" />
        Export
      </Button>
      <Button variant="outline" size="sm" onClick={openImport} data-testid="import-monitors">
        <Upload data-icon="inline-start" />
        Import
      </Button>

      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          setImportOpen(open);
          if (!open) setResult(null);
        }}
      >
        <DialogContent className="sm:max-w-md" data-testid="import-dialog">
          <DialogHeader>
            <DialogTitle>Import monitors</DialogTitle>
            <DialogDescription>
              Paste an export file or choose a .json file. Up to 100 monitors per import; entries are
              validated like monitor creation and applied one by one.
            </DialogDescription>
          </DialogHeader>

          {result ? (
            <div className="flex flex-col gap-3 text-sm" data-testid="import-result">
              <p>
                Created <span className="font-medium">{result.created}</span> monitor(s)
                {result.failed.length > 0 && (
                  <>
                    {" "}
                    · <span className="text-down-text">{result.failed.length} failed</span>
                  </>
                )}
              </p>
              {result.failed.length > 0 && (
                <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto rounded-lg border bg-muted/40 p-2.5 text-[12.5px]">
                  {result.failed.map((f) => (
                    <li key={f.index} className="text-muted-foreground">
                      <span className="font-mono text-foreground">#{f.index}</span> {f.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  aria-label="Choose monitor JSON file"
                  className="sr-only"
                  aria-label="Choose import file"
                  onChange={(e) => void pickFile(e.target.files?.[0])}
                  data-testid="import-file"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fileRef.current?.click()}
                  disabled={busy}
                >
                  Choose file
                </Button>
                {fileName && <span className="truncate text-[12.5px] text-muted-foreground">{fileName}</span>}
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="import-json" className="text-[12.5px] text-muted-foreground">
                  or paste JSON
                </label>
                <textarea
                  id="import-json"
                  value={raw}
                  onChange={(e) => {
                    setRaw(e.target.value);
                    setResult(null);
                  }}
                  rows={6}
                  spellCheck={false}
                  placeholder='{"version": 1, "monitors": [{ "name": "api", "type": "http", "target": "https://example.com" }]}'
                  className="w-full rounded-lg border border-input bg-transparent p-2.5 font-mono text-[12.5px] transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={busy}
                  data-testid="import-json"
                />
                {preview && "error" in preview && (
                  <p role="alert" className="text-[12.5px] text-down-text" data-testid="import-preview-error">
                    {preview.error}
                  </p>
                )}
                {preview && !("error" in preview) && (
                  <p role="status" className="text-[12.5px] text-muted-foreground" data-testid="import-preview-count">
                    {preview.count} monitor(s) found
                    {preview.invalid > 0 && <> · {preview.invalid} missing name/target</>}
                    {preview.count > 100 && <> · over the 100 per import limit</>}
                  </p>
                )}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setImportOpen(false)} disabled={busy}>
              {result ? "Done" : "Cancel"}
            </Button>
            {!result && (
              <Button size="sm" disabled={busy || !previewOk} onClick={() => void importMonitors()} data-testid="import-submit">
                {busy ? "Importing..." : "Import"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
