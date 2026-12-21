import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import type { McpMeta } from "../mcp-types";
import { NewMcpToken } from "./new-token";

export const metadata: Metadata = {
  title: "Create MCP token",
};

export const dynamic = "force-dynamic";

export default async function NewMcpTokenPage() {
  const { workspace, workspaces } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");

  const metaRes = await apiFetch("/v1/mcp/meta");
  if (!metaRes.ok) notFound();
  const meta = (await metaRes.json()) as McpMeta;

  return (
    <NewMcpToken
      meta={meta}
      workspaces={workspaces.map((w) => ({ id: w.id, name: w.name, role: w.role }))}
      currentWorkspaceId={workspace.id}
    />
  );
}
