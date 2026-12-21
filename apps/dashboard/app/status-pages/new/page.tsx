import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { apiFetch, type Monitor } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { DesignerSkeleton } from "@/components/skeletons";
import StatusPageDesigner from "../designer";

export const metadata: Metadata = {
  title: "New status page",
};

export const dynamic = "force-dynamic";

/** Full-screen designer, create mode. */
export default function NewStatusPagePage() {
  return (
    <Suspense fallback={<DesignerSkeleton />}>
      <NewStatusPageContent />
    </Suspense>
  );
}

async function NewStatusPageContent() {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const res = await apiFetch("/v1/monitors");
  if (res.status === 401) redirect("/login");
  const monitors = res.ok ? ((await res.json()) as Monitor[]) : [];

  return (
    <StatusPageDesigner
      mode="create"
      monitors={monitors}
      publicUrlBase={process.env.STATUSPAGE_PUBLIC_URL ?? ""}
    />
  );
}
