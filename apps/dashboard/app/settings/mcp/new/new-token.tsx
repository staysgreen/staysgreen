"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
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
import type { McpMeta, McpScopeInfo, WorkspaceOption } from "../mcp-types";

export function NewMcpToken({
  meta,
  workspaces,
  currentWorkspaceId,
}: {
  meta: McpMeta;
  workspaces: WorkspaceOption[];
  currentWorkspaceId: string;
}) {
  const [name, setName] = useState("");
  const [workspaceId, setWorkspaceId] = useState(currentWorkspaceId);
  const [presetId, setPresetId] = useState("read_only");
  const [scopes, setScopes] = useState<string[]>(
    meta.presets.find((p) => p.id === "read_only")?.scopes ?? [],
  );
  const [expiresInDays, setExpiresInDays] = useState(90);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, McpScopeInfo[]>();
    for (const scope of meta.scopes) {
      const list = map.get(scope.group) ?? [];
      list.push(scope);
      map.set(scope.group, list);
    }
    return [...map.entries()];
  }, [meta.scopes]);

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

  async function createToken(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/mcp/tokens", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          workspaceId: workspaceId === "__all__" ? null : workspaceId,
          scopes,
          expiresInDays,
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | { token?: string; error?: string }
        | null;
      if (!res.ok || !body?.token) {
        setError(body?.error ?? "Could not create the token.");
        return;
      }
      setCreatedToken(body.token);
    } catch {
      setError("Could not create the token.");
    } finally {
      setBusy(false);
    }
  }

  if (createdToken) {
    return (
      <div className="space-y-4">
        <Link
          href="/settings/mcp"
          className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          MCP & AI access
        </Link>
        <Card>
          <CardHeader>
            <MicroLabel className="block">New token — copy it now</MicroLabel>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-[12.5px] text-muted-foreground">
              This is the only time the full token is shown. Store it securely.
            </p>
            <code
              data-testid="created-mcp-token"
              className="block break-all rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-[12px]"
            >
              {createdToken}
            </code>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(createdToken);
                  toast.success("Token copied to clipboard.");
                }}
              >
                Copy token
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/settings/mcp">Done</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <form onSubmit={createToken} className="space-y-4" aria-busy={busy || undefined}>
      <div>
        <Link
          href="/settings/mcp"
          className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          MCP & AI access
        </Link>
        <h2 className="mt-2 text-[18px] font-semibold">Create personal access token</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Choose what the token can access. Effective permissions are capped by your workspace role.
        </p>
      </div>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Token details</MicroLabel>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="mcp-token-name" className="text-[13px]">
                Token name
              </Label>
              <Input
                id="mcp-token-name"
                className="mt-1.5"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Claude ops agent"
              />
            </div>
            <div>
              <Label htmlFor="mcp-token-expiry" className="text-[13px]">
                Expires in (days)
              </Label>
              <Input
                id="mcp-token-expiry"
                type="number"
                min={1}
                max={3650}
                className="mt-1.5"
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(Number(e.target.value) || 90)}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="mcp-token-workspace" className="text-[13px]">
              Workspace access
            </Label>
            <select
              id="mcp-token-workspace"
              className="mt-1.5 h-8 w-full rounded-lg border border-border bg-background px-2 text-[13px]"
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
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Permissions</MicroLabel>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label htmlFor="mcp-token-preset" className="text-[13px]">
              Permission preset
            </Label>
            <select
              id="mcp-token-preset"
              className="mt-1.5 h-8 w-full rounded-lg border border-border bg-background px-2 text-[13px] sm:max-w-xs"
              value={presetId}
              onChange={(e) => applyPreset(e.target.value)}
            >
              {meta.presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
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
                          <span>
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
                  const scope = meta.scopes.find((s) => s.name === scopeName);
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
              <Link href="/settings/mcp">Cancel</Link>
            </Button>
            <Button
              type="submit"
              disabled={busy || scopes.length === 0 || !name.trim()}
              aria-busy={busy || undefined}
            >
              {busy ? "Creating…" : "Create token"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
