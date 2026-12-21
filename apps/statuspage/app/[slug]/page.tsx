import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { feedUrlFor, fetchPublicHistory, fetchPublicPage, parseHistoryPage, StatusPageView } from "../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Feed auto-discovery <link rel="alternate"> in the document head. */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return {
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
