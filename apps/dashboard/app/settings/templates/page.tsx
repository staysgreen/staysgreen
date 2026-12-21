import { redirect } from "next/navigation";
import { apiFetch, type IncidentTemplate, type StarterIncidentTemplate } from "@/lib/api";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { getSessionToken } from "@/lib/session";
import { TemplatesManager } from "./templates-manager";

export const dynamic = "force-dynamic";

export default async function IncidentTemplatesPage() {
  const token = await getSessionToken();
  if (!token) redirect("/login");
  const { workspace } = await getActiveWorkspace();
  if (!workspace) redirect("/workspaces");

  const [templatesRes, suggestionsRes] = await Promise.all([
    apiFetch("/v1/incident-templates"),
    apiFetch("/v1/incident-templates/suggestions"),
  ]);
  if (templatesRes.status === 401) redirect("/login");
  const templates = templatesRes.ok ? ((await templatesRes.json()) as IncidentTemplate[]) : [];
  const suggestions = suggestionsRes.ok
    ? ((await suggestionsRes.json()) as StarterIncidentTemplate[])
    : [];
  const canWrite = workspace.role !== "viewer";
  const loadError =
    !templatesRes.ok || !suggestionsRes.ok
      ? "Could not load incident templates from the API. Reload the page to try again."
      : null;

  return (
    <TemplatesManager
      initialTemplates={templates}
      suggestions={suggestions}
      canWrite={canWrite}
      loadError={loadError}
    />
  );
}
