import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { API_URL, apiFetch, type Monitor, type StatusPage } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { DesignerSkeleton } from "@/components/skeletons";
import StatusPageDesigner from "../designer";
import type { PublicHistory, PublicPage } from "../editor-helpers";

export const metadata: Metadata = {
  title: "Status page designer",
};

export const dynamic = "force-dynamic";

/** Full-screen designer, edit mode. */
export default function StatusPageDesignerPage(props: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<DesignerSkeleton />}>
      <StatusPageDesignerContent {...props} />
    </Suspense>
  );
}

async function StatusPageDesignerContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const token = await getSessionToken();
  if (!token) redirect("/login");
  const { id } = await params;

  const [pagesRes, monitorsRes] = await Promise.all([
    apiFetch("/v1/status-pages"),
    apiFetch("/v1/monitors"),
  ]);
  if (pagesRes.status === 401 || monitorsRes.status === 401) redirect("/login");

  const pages = pagesRes.ok ? ((await pagesRes.json()) as StatusPage[]) : [];
  const page = pages.find((p) => p.id === id);
  if (!page) notFound();

  const monitors = monitorsRes.ok ? ((await monitorsRes.json()) as Monitor[]) : [];

  // Real check/uptime data for the preview (public endpoints, no auth).
  // May 404 right after creation — the designer synthesizes fixtures instead.
  const [publicRes, historyRes] = await Promise.all([
    fetch(`${API_URL}/v1/public/status-pages/${encodeURIComponent(page.slug)}`, {
      cache: "no-store",
    }).catch(() => null),
    fetch(`${API_URL}/v1/public/status-pages/${encodeURIComponent(page.slug)}/history?page=1`, {
      cache: "no-store",
    }).catch(() => null),
  ]);
  const publicPage: PublicPage | null =
    publicRes && publicRes.ok ? ((await publicRes.json()) as PublicPage) : null;
  const publicHistory: PublicHistory | null =
    historyRes && historyRes.ok ? ((await historyRes.json()) as PublicHistory) : null;

  return (
    <StatusPageDesigner
      mode="edit"
      page={page}
      monitors={monitors}
      publicPage={publicPage}
      publicHistory={publicHistory}
      publicUrlBase={process.env.STATUSPAGE_PUBLIC_URL ?? ""}
    />
  );
}
