import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { apiFetch, type Incident, type Monitor } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { PostmortemEditor } from "./postmortem-editor";

export const dynamic = "force-dynamic";

export default async function IncidentPostmortemPage({
  params,
}: {
  params: Promise<{ id: string; incidentId: string }>;
}) {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const { id, incidentId } = await params;
  const [monitorRes, incidentRes, meRes] = await Promise.all([
    apiFetch(`/v1/monitors/${id}`),
    apiFetch(`/v1/monitors/${id}/incidents/${incidentId}`),
    apiFetch("/v1/auth/me"),
  ]);

  if (monitorRes.status === 401 || incidentRes.status === 401) redirect("/login");
  if (monitorRes.status === 404 || incidentRes.status === 404) notFound();

  if (!monitorRes.ok || !incidentRes.ok) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10">
        <p className="text-sm text-down-text">Could not load this incident postmortem.</p>
        <Link
          href={`/monitors/${id}`}
          className="mt-2 inline-block text-sm underline underline-offset-4"
        >
          ← Back to monitor
        </Link>
      </div>
    );
  }

  const monitor = (await monitorRes.json()) as Monitor;
  const incident = (await incidentRes.json()) as Incident;
  const role = meRes.ok ? ((await meRes.json()) as { role?: string }).role : undefined;

  return (
    <PostmortemEditor
      monitor={monitor}
      incident={incident}
      canWrite={role !== "viewer"}
    />
  );
}
