"use client";

import { useState } from "react";
import { Button, Card, CardContent, CardHeader, Label, MicroLabel } from "@staysgreen/ui";
import { BrandWordmark } from "@/components/brand";

interface AuthorizeInfo {
  client: { clientId: string; name: string };
  redirectUri: string;
  scopes: Array<{ name: string; title: string; description: string; group: string }>;
  presets: Array<{ id: string; title: string; scopes: string[] }>;
  workspaces: Array<{ id: string; name: string; role: string }>;
  defaultWorkspaceId: string | null;
}

export function OAuthConsent({
  info,
  params,
}: {
  info: AuthorizeInfo;
  params: Record<string, string>;
}) {
  const initialWorkspace =
    info.defaultWorkspaceId && info.workspaces.some((w) => w.id === info.defaultWorkspaceId)
      ? info.defaultWorkspaceId
      : "__all__";
  const [workspaceMode, setWorkspaceMode] = useState<string>(initialWorkspace);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  let redirectHost = info.redirectUri;
  try {
    const url = new URL(info.redirectUri);
    redirectHost = url.host;
  } catch {
    // keep raw
  }
  const isLocalhost =
    redirectHost.startsWith("localhost") ||
    redirectHost.startsWith("127.0.0.1") ||
    redirectHost.startsWith("[::1]");

  async function decide(decision: "approve" | "deny") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/mcp/oauth/approve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...params,
          decision,
          workspaceId: workspaceMode === "__all__" ? null : workspaceMode,
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | { redirectUrl?: string; error?: string; error_description?: string }
        | null;
      if (!res.ok || !body?.redirectUrl) {
        setError(body?.error_description ?? body?.error ?? "Could not complete the authorization.");
        return;
      }
      window.location.href = body.redirectUrl;
    } catch {
      setError("Could not complete the authorization.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-56px)] max-w-lg flex-col items-center justify-center px-4 py-12">
      <h1 className="sr-only">Authorize {info.client.name}</h1>
      <div className="mb-6 flex flex-col items-center">
        <BrandWordmark />
      </div>
      <Card className="w-full">
        <CardHeader>
          <MicroLabel className="block">Authorize MCP client</MicroLabel>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <h1 className="text-[15px] font-semibold">Authorize {info.client.name}</h1>
            <p className="mt-1 text-[12px] text-muted-foreground">
              wants access to your StaysGreen workspace and will redirect back to:
            </p>
            <code className="mt-1.5 block break-all rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-[12px]">
              {info.redirectUri}
            </code>
            {isLocalhost && (
              <p className="mt-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
                This client redirects to a localhost address. Make sure you started this
                authorization from an application you trust.
              </p>
            )}
          </div>

          <div>
            <MicroLabel className="mb-2 block">Requested permissions</MicroLabel>
            <ul className="space-y-1.5 rounded-md border border-border p-3">
              {info.scopes.map((scope) => (
                <li key={scope.name} className="text-[12px]">
                  <span className="font-medium">{scope.title}</span>{" "}
                  <code className="font-mono text-[11px] text-muted-foreground">{scope.name}</code>
                  {scope.description && (
                    <span className="block text-[11.5px] text-muted-foreground">
                      {scope.description}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <Label htmlFor="oauth-workspace" className="text-[13px]">
              Workspace access
            </Label>
            <select
              id="oauth-workspace"
              className="mt-1.5 h-8 w-full rounded-lg border border-border bg-background px-2 text-[13px]"
              value={workspaceMode}
              onChange={(e) => setWorkspaceMode(e.target.value)}
            >
              <option value="__all__">All workspaces I can access</option>
              {info.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.role})
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              A single workspace limits every tool call to that workspace. All-workspaces access
              still enforces your current role and the selected scopes on every call.
            </p>
          </div>

          {error && (
            <p role="alert" className="text-[12px] text-destructive">
              {error}
            </p>
          )}

          <div className="flex flex-wrap gap-2" aria-busy={busy || undefined}>
            <Button type="button" disabled={busy} aria-busy={busy || undefined} onClick={() => void decide("approve")}>
              {busy ? "Working…" : "Allow access"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void decide("deny")}
            >
              Deny
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
