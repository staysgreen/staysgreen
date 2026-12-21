import { notFound, redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import type { ApiTokenMeta } from "../api-token-types";
import { NewApiToken } from "./new-token";

export const dynamic = "force-dynamic";

export default async function NewApiTokenPage() {
  const { workspace, workspaces } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");

  const metaRes = await apiFetch("/v1/api-tokens/meta");
  if (!metaRes.ok) notFound();
  const meta = (await metaRes.json()) as ApiTokenMeta;

  return (
    <NewApiToken
      meta={meta}
      workspaces={workspaces.map((w) => ({ id: w.id, name: w.name, role: w.role }))}
      currentWorkspaceId={workspace.id}
    />
  );
}
