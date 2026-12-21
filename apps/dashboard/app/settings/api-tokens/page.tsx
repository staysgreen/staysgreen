import { notFound, redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { ApiTokens } from "./api-tokens";
import type { ApiTokenItem, ApiTokenMeta } from "./api-token-types";

export const dynamic = "force-dynamic";

export default async function ApiTokensSettingsPage() {
  const { workspace, workspaces } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");

  const [metaRes, tokensRes] = await Promise.all([
    apiFetch("/v1/api-tokens/meta"),
    apiFetch("/v1/api-tokens"),
  ]);
  if (!metaRes.ok) notFound();
  const meta = (await metaRes.json()) as ApiTokenMeta;
  const tokens = tokensRes.ok ? ((await tokensRes.json()) as ApiTokenItem[]) : [];

  return (
    <ApiTokens
      meta={meta}
      initialTokens={tokens}
      workspaces={workspaces.map((w) => ({ id: w.id, name: w.name, role: w.role }))}
    />
  );
}
