import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { feedUrlFor, fetchPublicHistory, fetchPublicPage, parseHistoryPage, StatusPageView } from "../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Page title from the public page name + feed auto-discovery <link rel="alternate">. */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = await fetchPublicPage(slug);
  return {
    title: page?.name ?? "Status page not found",
    description: page
      ? `Live uptime status and incident history for ${page.name}.`
      : "This status page could not be found.",
    alternates: {
      types: {
        "application/rss+xml": [{ url: feedUrlFor(slug, "rss"), title: "Status updates (RSS)" }],
        "application/atom+xml": [{ url: feedUrlFor(slug, "atom"), title: "Status updates (Atom)" }],
      },
    },
  };
}

export default async function StatusPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { slug } = await params;
  const page = await fetchPublicPage(slug);
  if (!page) notFound();
  const history = await fetchPublicHistory(slug, parseHistoryPage((await searchParams).page));
  return <StatusPageView page={page} history={history} basePath={`/${encodeURIComponent(slug)}`} />;
}
