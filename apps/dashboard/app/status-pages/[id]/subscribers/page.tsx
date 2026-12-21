import { notFound, redirect } from "next/navigation";
import { apiFetch, type StatusPage } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { getActiveWorkspace } from "@/lib/active-workspace";
import type { SubscribersResponse } from "@/lib/subscribers";
import { SubscribersManager } from "./subscribers-manager";

export const dynamic = "force-dynamic";

export default async function StatusPageSubscribersPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const token = await getSessionToken();
  if (!token) redirect("/login");
  const { id } = await params;

  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");
  const canManage = workspace.role === "owner" || workspace.role === "admin";

  const [pageRes, subsRes, featuresRes] = await Promise.all([
    apiFetch(`/v1/status-pages/${encodeURIComponent(id)}`),
    apiFetch(`/v1/status-pages/${encodeURIComponent(id)}/subscribers?limit=25&offset=0`),
    apiFetch("/v1/features"),
  ]);
  if (pageRes.status === 401) redirect("/login");
  if (!pageRes.ok) notFound();
  const page = (await pageRes.json()) as StatusPage;
  const initialData = subsRes.ok ? ((await subsRes.json()) as SubscribersResponse) : null;
  const emailAvailable = featuresRes.ok
    ? ((await featuresRes.json()) as { email?: boolean }).email !== false
    : true;

  return (
    <SubscribersManager
      page={{ id: page.id, name: page.name, slug: page.slug }}
      initialData={initialData}
      canManage={canManage}
      emailAvailable={emailAvailable}
    />
  );
}
