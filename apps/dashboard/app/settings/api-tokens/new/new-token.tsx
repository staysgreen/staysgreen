"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Copy } from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  Input,
  Label,
  MicroLabel,
} from "@staysgreen/ui";
import { copyText } from "@/lib/clipboard";
import {
  formatDate,
  type ApiScopeInfo,
  type ApiTokenItem,
  type ApiTokenMeta,
  type WorkspaceOption,
} from "../api-token-types";

const EXPIRY_OPTIONS = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days (default)" },
  { value: "180", label: "180 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "Never expires" },
] as const;

const ERROR_MESSAGES: Record<string, string> = {
  invalid_body: "Check the token name, expiry and selected scopes.",
  unknown_scopes: "One or more selected scopes are not supported.",
  unknown_preset: "Unknown permission preset.",
  not_a_member: "You are not a member of the selected workspace.",
  not_found: "The request could not be completed. Reload and try again.",
};

export function NewApiToken({
  meta,
  workspaces,
  currentWorkspaceId,
}: {
  meta: ApiTokenMeta;
  workspaces: WorkspaceOption[];
  currentWorkspaceId: string;
}) {
  const [name, setName] = useState("");
  const [workspaceId, setWorkspaceId] = useState(currentWorkspaceId);
  const [expiry, setExpiry] = useState("90");
  const [presetId, setPresetId] = useState("read_only");
  const [scopes, setScopes] = useState<string[]>(
    meta.presets.find((p) => p.id === "read_only")?.scopes ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ token: string; item: ApiTokenItem } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (created) window.scrollTo({ top: 0 });
  }, [created]);

  const grouped = useMemo(() => {
    const map = new Map<string, ApiScopeInfo[]>();
    for (const scope of meta.scopes) {
      const list = map.get(scope.group) ?? [];
      list.push(scope);
      map.set(scope.group, list);
    }
    return [...map.entries()];
  }, [meta.scopes]);

  const scopeByName = useMemo(
    () => new Map(meta.scopes.map((scope) => [scope.name, scope])),
    [meta.scopes],
  );
  const selectedPreset = meta.presets.find((p) => p.id === presetId);
  const isCustom = presetId === "custom";

  function applyPreset(id: string) {
    setPresetId(id);
    const preset = meta.presets.find((p) => p.id === id);
    if (preset) setScopes([...preset.scopes]);
  }

  function toggleScope(scopeName: string) {
    setScopes((prev) =>
      prev.includes(scopeName) ? prev.filter((s) => s !== scopeName) : [...prev, scopeName],
    );
  }

  function workspaceLabel(id: string | null): string {
    if (id === null) return "All accessible workspaces";
    return workspaces.find((w) => w.id === id)?.name ?? id;
  }

  async function createToken(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/api-tokens", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          workspaceId: workspaceId === "__all__" ? null : workspaceId,
          scopes,
          expiresInDays: expiry === "never" ? null : Number(expiry),
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | { token?: string; item?: ApiTokenItem; error?: string }
        | null;
      if (!res.ok || !body?.token || !body.item) {
        setError(ERROR_MESSAGES[body?.error ?? ""] ?? body?.error ?? "Could not create the token.");
        return;
      }
      setCreated({ token: body.token, item: body.item });
    } catch {
      setError("Could not create the token. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function copyToken() {
    if (!created) return;
    const ok = await copyText(created.token);
    if (!ok) {
      toast.error("Copy failed — select the token and copy it manually.");
      return;
    }
    setCopied(true);
    toast.success("Token copied to clipboard.");
  }

  if (created) {
    const { item, token } = created;
    return (
      <div className="space-y-4">
        <Link
          href="/settings/api-tokens"
          className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          API tokens
        </Link>

        <Card>
          <CardHeader>
            <MicroLabel className="block">New token — copy it now</MicroLabel>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border border-pending/30 bg-pending/10 px-3 py-2 text-[12px] text-pending-text">
              This is the only time the full token will be shown. Store it in a password manager
              or secret store; it cannot be retrieved later.
            </div>

            <div className="space-y-2">
              <Label htmlFor="created-api-token" className="text-[12px]">
                Personal access token
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <code
                  id="created-api-token"
                  data-testid="created-api-token"
                  className="block min-w-0 flex-1 rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-[12px] break-all select-all"
                >
                  {token}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="copy-api-token"
                  className="shrink-0 sm:mt-0"
                  onClick={() => void copyToken()}
                >
                  {copied ? (
                    <Check className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="size-3.5" aria-hidden="true" />
                  )}
                  {copied ? "Copied" : "Copy token"}
                </Button>
              </div>
            </div>

            <dl className="grid gap-x-6 gap-y-2 rounded-md border border-border bg-muted/20 px-3 py-2.5 text-[12px] sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Name</dt>
                <dd className="font-medium break-words">{item.name}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Prefix</dt>
                <dd className="font-mono text-[11.5px]">{item.tokenPrefix}…</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Workspace</dt>
                <dd>{workspaceLabel(item.workspaceId)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Expires</dt>
                <dd>{formatDate(item.expiresAt)}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Scopes</dt>
                <dd className="mt-1 flex flex-wrap gap-1.5">
                  {item.scopes.map((scopeName) => (
                    <span
                      key={scopeName}
                      title={scopeByName.get(scopeName)?.description ?? scopeName}
                      className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
                    >
                      {scopeName}
                    </span>
                  ))}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
              <Button asChild size="sm">
                <Link href="/settings/api-tokens">Done</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/settings/api-tokens/new">Create another</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <form onSubmit={createToken} className="space-y-4">
      <div>
        <Link
          href="/settings/api-tokens"
          className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          API tokens
        </Link>
        <h2 className="mt-2 text-[18px] font-semibold">Create API token</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Choose what the token can access. Effective permissions are capped by your role in the
          selected workspace.
        </p>
      </div>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Token details</MicroLabel>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="api-token-name" className="text-[13px]">
                Token name
              </Label>
              <Input
                id="api-token-name"
                className="mt-1.5"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="CI deploy"
                autoComplete="off"
              />
            </div>
            <div>
              <Label htmlFor="api-token-expiry" className="text-[13px]">
                Expiry
              </Label>
              <select
                id="api-token-expiry"
                className="mt-1.5 h-8 w-full rounded-lg border border-border bg-background px-2 text-[13px]"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
              >
                {EXPIRY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11.5px] text-muted-foreground">
                Optional — you can revoke a token at any time.
              </p>
            </div>
          </div>
          <div>
            <Label htmlFor="api-token-workspace" className="text-[13px]">
              Workspace access
            </Label>
            <select
              id="api-token-workspace"
              className="mt-1.5 h-8 w-full rounded-lg border border-border bg-background px-2 text-[13px] sm:max-w-md"
              value={workspaceId}
              onChange={(e) => setWorkspaceId(e.target.value)}
            >
              <option value="__all__">All accessible workspaces (multi-workspace)</option>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.role})
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              A pinned token can only act in that workspace; multi-workspace tokens require{" "}
              <code className="font-mono">x-workspace-id</code> or use your first workspace.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Permissions</MicroLabel>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label htmlFor="api-token-preset" className="text-[13px]">
              Permission preset
            </Label>
            <select
              id="api-token-preset"
              className="mt-1.5 h-8 w-full rounded-lg border border-border bg-background px-2 text-[13px] sm:max-w-xs"
              value={presetId}
              onChange={(e) => applyPreset(e.target.value)}
            >
              {meta.presets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.title}
                </option>
              ))}
              <option value="custom">Custom</option>
            </select>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              {selectedPreset?.description ?? "Choose individual scopes below."}
            </p>
          </div>

          {isCustom ? (
            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <MicroLabel className="block">Scopes</MicroLabel>
                <button
                  type="button"
                  className="text-[11.5px] text-muted-foreground underline hover:text-foreground"
                  onClick={() => applyPreset("read_only")}
                >
                  Reset to Read-only
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {grouped.map(([group, list]) => (
                  <div key={group} className="rounded-md border border-border p-3">
                    <p className="mb-2 text-[12px] font-medium">{group}</p>
                    <div className="space-y-2">
                      {list.map((scope) => (
                        <label key={scope.name} className="flex items-start gap-2 text-[12px]">
                          <Checkbox
                            className="mt-0.5"
                            checked={scopes.includes(scope.name)}
                            onCheckedChange={() => toggleScope(scope.name)}
                            aria-label={`${scope.title} (${scope.name})`}
                          />
                          <span className="min-w-0">
                            <span className="font-medium">{scope.title}</span>{" "}
                            <code className="font-mono text-[11px] text-muted-foreground">
                              {scope.name}
                            </code>
                            <span className="block text-[11.5px] text-muted-foreground">
                              {scope.description}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <MicroLabel className="block">Included scopes</MicroLabel>
                <button
                  type="button"
                  className="text-[11.5px] text-muted-foreground underline hover:text-foreground"
                  onClick={() => setPresetId("custom")}
                >
                  Customize scopes
                </button>
              </div>
              <div
                data-testid="included-scopes"
                className="flex flex-wrap gap-1.5 rounded-md border border-border p-3"
              >
                {scopes.map((scopeName) => {
                  const scope = scopeByName.get(scopeName);
                  return (
                    <span
                      key={scopeName}
                      title={scope?.description}
                      className="rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                    >
                      {scopeName}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="text-[12px] text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
            <Button asChild type="button" variant="ghost">
              <Link href="/settings/api-tokens">Cancel</Link>
            </Button>
            <Button type="submit" disabled={busy || scopes.length === 0 || !name.trim()}>
              {busy ? "Creating…" : "Create token"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
