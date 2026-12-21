"use client";

import Link from "next/link";
import { useState } from "react";
import { KeyRound, Plus } from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardHeader,
  MicroLabel,
} from "@staysgreen/ui";
import { ConfirmAction } from "@/components/confirm-action";
import {
  formatDate,
  type ApiTokenItem,
  type ApiTokenMeta,
  type WorkspaceOption,
} from "./api-token-types";

function statusFor(token: ApiTokenItem): { label: string; className: string } {
  if (token.revokedAt) return { label: "Revoked", className: "text-muted-foreground" };
  if (!token.active) return { label: "Expired", className: "text-pending-text" };
  return { label: "Active", className: "text-up-text" };
}

function TokenStatus({ token }: { token: ApiTokenItem }) {
  const status = statusFor(token);
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-[11px] font-medium ${status.className}`}
    >
      {status.label}
    </span>
  );
}

export function ApiTokens({
  meta,
  workspaces,
  initialTokens,
}: {
  meta: ApiTokenMeta;
  workspaces: WorkspaceOption[];
  initialTokens: ApiTokenItem[];
}) {
  const [tokens, setTokens] = useState(initialTokens);
  const scopeByName = new Map(meta.scopes.map((scope) => [scope.name, scope]));

  async function revokeToken(id: string) {
    const res = await fetch(`/api/api-tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Could not revoke the token. Please try again.");
      return;
    }
    setTokens((prev) =>
      prev.map((token) =>
        token.id === id
          ? { ...token, revokedAt: new Date().toISOString(), active: false }
          : token,
      ),
    );
    toast.success("Token revoked.");
  }

  function workspaceLabel(id: string | null): string {
    if (id === null) return "All accessible workspaces";
    return workspaces.find((w) => w.id === id)?.name ?? id;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-[18px] font-semibold">API tokens</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Scoped personal access tokens for the REST API. Effective permissions are your
            workspace role capped by the token&apos;s scopes.
          </p>
        </div>
        <Button asChild size="sm" className="shrink-0">
          <Link href="/settings/api-tokens/new">
            <Plus className="size-3.5" aria-hidden="true" />
            Create token
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Using a token</MicroLabel>
        </CardHeader>
        <CardContent className="space-y-2.5">
          <p className="text-[12.5px] text-muted-foreground">
            Send the token as a bearer credential. Workspace-pinned tokens always act in their
            pinned workspace; multi-workspace tokens use the{" "}
            <code className="font-mono text-[11.5px]">x-workspace-id</code> header or your first
            workspace.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <code className="block overflow-x-auto rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-[11.5px] whitespace-nowrap">
              Authorization: Bearer sg_pat_…
            </code>
            <code className="block overflow-x-auto rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-[11.5px] whitespace-nowrap">
              X-Workspace-Id: &lt;workspace-uuid&gt;
            </code>
          </div>
          <p className="text-[12px] text-muted-foreground">
            The OpenAPI 3.1 specification is served publicly at{" "}
            <code className="font-mono text-[11.5px]">GET /openapi.json</code>; curl examples
            and scope details are in <code className="font-mono text-[11.5px]">docs/API.md</code>.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <MicroLabel className="block">Personal access tokens</MicroLabel>
          <CardAction>
            <span className="text-[11.5px] text-muted-foreground">
              {tokens.length} {tokens.length === 1 ? "token" : "tokens"}
            </span>
          </CardAction>
        </CardHeader>
        <CardContent>
          {tokens.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border px-4 py-8 text-center">
              <KeyRound className="size-5 text-muted-foreground" aria-hidden="true" />
              <p className="text-[13px] font-medium">No API tokens yet</p>
              <p className="max-w-sm text-[12px] text-muted-foreground">
                Create a scoped token to call the REST API from scripts, CI jobs or monitoring
                integrations.
              </p>
              <Button asChild size="sm" variant="outline" className="mt-1">
                <Link href="/settings/api-tokens/new">Create your first token</Link>
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {tokens.map((token) => (
                <li
                  key={token.id}
                  data-testid={`api-token-${token.id}`}
                  className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="text-[13px] font-medium">{token.name}</p>
                      <code className="rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {token.tokenPrefix}…
                      </code>
                      <TokenStatus token={token} />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] font-medium">
                        {workspaceLabel(token.workspaceId)}
                      </span>
                      {token.scopes.map((scopeName) => {
                        const scope = scopeByName.get(scopeName);
                        return (
                          <span
                            key={scopeName}
                            title={scope?.description ?? scopeName}
                            className="rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
                          >
                            {scopeName}
                          </span>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-muted-foreground">
                      <span>Created {formatDate(token.createdAt)}</span>
                      <span>Last used {formatDate(token.lastUsedAt)}</span>
                      <span>Expires {formatDate(token.expiresAt)}</span>
                      {token.revokedAt && <span>Revoked {formatDate(token.revokedAt)}</span>}
                    </div>
                  </div>

                  {token.active && (
                    <div className="shrink-0 sm:pt-0.5">
                      <ConfirmAction
                        trigger={
                          <Button type="button" size="sm" variant="outline">
                            Revoke
                          </Button>
                        }
                        title="Revoke this API token?"
                        description={`Applications using “${token.name}” will immediately receive 401 errors. This cannot be undone.`}
                        confirmLabel="Revoke token"
                        onConfirm={() => revokeToken(token.id)}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
