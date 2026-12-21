"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardHeader,
  MicroLabel,
} from "@staysgreen/ui";
import {
  formatDate,
  type McpConnectionItem,
  type McpMeta,
  type McpTokenItem,
  type WorkspaceOption,
} from "./mcp-types";

export function McpAccess({
  meta,
  workspaces,
  initialTokens,
  initialConnections,
}: {
  meta: McpMeta;
  workspaces: WorkspaceOption[];
  initialTokens: McpTokenItem[];
  initialConnections: McpConnectionItem[];
}) {
  const [tokens, setTokens] = useState(initialTokens);
  const [connections, setConnections] = useState(initialConnections);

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
          <p className="break-words text-[12px] text-muted-foreground">
            Remote clients can discover OAuth metadata at{" "}
            <code className="break-all font-mono">{meta.issuer}/.well-known/oauth-protected-resource</code>. For
            simple agents, create a personal access token and send{" "}
            <code className="break-all font-mono">Authorization: Bearer &lt;token&gt;</code>.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Personal access tokens</MicroLabel>
          <CardAction>
            <Button asChild size="sm">
              <Link href="/settings/mcp/new">Create token</Link>
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {tokens.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">
              No personal access tokens yet. Create one to connect an AI agent.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {tokens.map((token) => (
                <li
                  key={token.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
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
                <li
                  key={conn.clientId}
                  className="flex flex-wrap items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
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
