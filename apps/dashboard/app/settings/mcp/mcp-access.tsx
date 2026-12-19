"use client";

import { useMemo, useState } from "react";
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

export interface McpScopeInfo {
  name: string;
  title: string;
  description: string;
  group: string;
}

export interface McpPresetInfo {
  id: string;
  title: string;
  description: string;
  scopes: string[];
}

export interface McpMeta {
  publicUrl: string;
  issuer: string;
  scopes: McpScopeInfo[];
  presets: McpPresetInfo[];
}

export interface McpTokenItem {
  id: string;
  name: string;
  kind: string;
  workspaceId: string | null;
  scopes: string[];
  tokenPrefix: string;
  clientId: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  active: boolean;
}

export interface McpConnectionItem {
  clientId: string;
  clientName: string | null;
  scopes: string[];
  workspaceIds: Array<string | null>;
  createdAt: string;
  lastUsedAt: string | null;
  tokenCount: number;
}

export interface WorkspaceOption {
  id: string;
  name: string;
  role: string;
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

export function McpAccess({
  meta,
  workspaces,
  currentWorkspaceId,
  initialTokens,
  initialConnections,
}: {
  meta: McpMeta;
  workspaces: WorkspaceOption[];
  currentWorkspaceId: string;
  initialTokens: McpTokenItem[];
  initialConnections: McpConnectionItem[];
}) {
  const [tokens, setTokens] = useState(initialTokens);
  const [connections, setConnections] = useState(initialConnections);
  const [name, setName] = useState("");
  const [workspaceId, setWorkspaceId] = useState(currentWorkspaceId);
  const [presetId, setPresetId] = useState("read_only");
  const [scopes, setScopes] = useState<string[]>(
    meta.presets.find((p) => p.id === "read_only")?.scopes ?? [],
  );
  const [expiresInDays, setExpiresInDays] = useState(90);
  const [busy, setBusy] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, McpScopeInfo[]>();
    for (const scope of meta.scopes) {
      const list = map.get(scope.group) ?? [];
      list.push(scope);
      map.set(scope.group, list);
    }
    return [...map.entries()];
  }, [meta.scopes]);

  function applyPreset(id: string) {
    setPresetId(id);
    const preset = meta.presets.find((p) => p.id === id);
    if (preset) setScopes([...preset.scopes]);
  }

  function toggleScope(scopeName: string) {
    setPresetId("custom");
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
        | { token?: string; item?: McpTokenItem; error?: string }
        | null;
      if (!res.ok || !body?.token || !body.item) {
        setError(body?.error ?? "Could not create the token.");
        return;
      }
      setCreatedToken(body.token);
      setTokens((prev) => [body.item as McpTokenItem, ...prev]);
      setName("");
    } catch {
      setError("Could not create the token.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeToken(id: string) {
    const res = await fetch(`/api/mcp/tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      setTokens((prev) =>
        prev.map((t) => (t.id === id ? { ...t, revokedAt: new Date().toISOString(), active: false } : t)),
      );
    }
  }

  async function revokeConnection(clientId: string) {
    const res = await fetch("/api/mcp/connections", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId }),
    });
    if (res.ok) setConnections((prev) => prev.filter((c) => c.clientId !== clientId));
  }

  function workspaceLabel(id: string | null): string {
    if (id === null) return "All accessible workspaces";
    return workspaces.find((w) => w.id === id)?.name ?? id;
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-[18px] font-semibold">MCP & AI access</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Connect AI agents to this workspace through the Model Context Protocol. Tokens are scoped,
          workspace-aware and every tool call is audited.
        </p>
      </div>

      <Card>
        <CardHeader>
          <MicroLabel className="block">MCP endpoint</MicroLabel>
        </CardHeader>
        <CardContent className="space-y-2">
          <code className="block break-all rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-[12px]">
            {meta.publicUrl}
          </code>
          <p className="text-[12px] text-muted-foreground">
            Remote clients can discover OAuth metadata at{" "}
            <code className="font-mono">{meta.issuer}/.well-known/oauth-protected-resource</code>. For
            simple agents, create a personal access token below and send{" "}
            <code className="font-mono">Authorization: Bearer &lt;token&gt;</code>.
          </p>
        </CardContent>
      </Card>

      {createdToken && (
        <Card className="border-up-text/40">
          <CardHeader>
            <MicroLabel className="block">New token — copy it now</MicroLabel>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-[12px] text-muted-foreground">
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
              <Button type="button" size="sm" variant="outline" onClick={() => setCreatedToken(null)}>
                Dismiss
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <MicroLabel className="block">Create personal access token</MicroLabel>
        </CardHeader>
        <CardContent>
          <form onSubmit={createToken} className="space-y-4">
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
              <div>
                <Label htmlFor="mcp-token-preset" className="text-[13px]">
                  Permission preset
                </Label>
                <select
                  id="mcp-token-preset"
                  className="mt-1.5 h-8 w-full rounded-lg border border-border bg-background px-2 text-[13px]"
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
                  {meta.presets.find((p) => p.id === presetId)?.description ??
                    "Choose individual scopes below."}
                </p>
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
              <MicroLabel className="mb-2 block">Scopes</MicroLabel>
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

            {error && <p className="text-[12px] text-destructive">{error}</p>}
            <Button type="submit" disabled={busy || scopes.length === 0 || !name.trim()}>
              {busy ? "Creating…" : "Create token"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Personal access tokens</MicroLabel>
        </CardHeader>
        <CardContent>
          {tokens.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">No personal access tokens yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {tokens.map((token) => (
                <li key={token.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium">
                      {token.name}{" "}
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {token.tokenPrefix}…
                      </span>
                    </p>
                    <p className="text-[11.5px] text-muted-foreground">
                      {workspaceLabel(token.workspaceId)} · {token.scopes.length} scope(s) · created{" "}
                      {formatDate(token.createdAt)} · expires {formatDate(token.expiresAt)}
                    </p>
                    <p className="text-[11.5px] text-muted-foreground">
                      Last used: {formatDate(token.lastUsedAt)} ·{" "}
                      {token.active ? "Active" : token.revokedAt ? "Revoked" : "Expired"}
                    </p>
                  </div>
                  {token.active && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void revokeToken(token.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Connected OAuth applications</MicroLabel>
        </CardHeader>
        <CardContent>
          {connections.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">
              No OAuth-connected MCP clients yet. Clients that support OAuth will show up here
              after you approve them.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {connections.map((conn) => (
                <li key={conn.clientId} className="flex flex-wrap items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="break-all text-[13px] font-medium">
                      {conn.clientName ?? conn.clientId}
                    </p>
                    <p className="text-[11.5px] text-muted-foreground">
                      {conn.scopes.length} scope(s) · workspaces:{" "}
                      {conn.workspaceIds.map((id) => workspaceLabel(id)).join(", ") || "—"}
                    </p>
                    <p className="text-[11.5px] text-muted-foreground">
                      Connected {formatDate(conn.createdAt)} · last used {formatDate(conn.lastUsedAt)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void revokeConnection(conn.clientId)}
                  >
                    Revoke access
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
