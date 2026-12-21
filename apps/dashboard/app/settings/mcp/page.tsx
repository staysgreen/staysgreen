import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import {
  type McpConnectionItem,
  type McpMeta,
  type McpTokenItem,
} from "./mcp-types";
import { McpAccess } from "./mcp-access";

export const metadata: Metadata = {
  title: "MCP & AI access",
};

export const dynamic = "force-dynamic";

export default async function McpSettingsPage() {
  const { workspace, workspaces } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");

  const metaRes = await apiFetch("/v1/mcp/meta");
  if (!metaRes.ok) notFound();
  const meta = (await metaRes.json()) as McpMeta;

  const tokensRes = await apiFetch("/v1/mcp/tokens");
  const data = tokensRes.ok
    ? ((await tokensRes.json()) as { tokens?: McpTokenItem[]; connections?: McpConnectionItem[] })
    : { tokens: [], connections: [] };

  return (
    <McpAccess
      meta={meta}
      workspaces={workspaces.map((w) => ({ id: w.id, name: w.name, role: w.role }))}
      initialTokens={data.tokens ?? []}
      initialConnections={data.connections ?? []}
    />
  );
}
