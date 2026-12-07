import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { fetchPublicHistory, fetchPublicPage, parseHistoryPage, resolveHostToSlug, StatusPageView } from "./view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Root of the statuspage app.
 *
 * - On the primary hosts (env PRIMARY_STATUSPAGE_DOMAINS): landing placeholder.
 * - On any other host: treated as a custom domain — resolved via the API's
 *   public domain lookup (DNS-verified domains only) and renders that page.
 */
export default async function StatusHome({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const host = (await headers()).get("host");
  const slug = await resolveHostToSlug(host);

  if (slug) {
    const page = await fetchPublicPage(slug);
    if (!page) notFound();
    const history = await fetchPublicHistory(slug, parseHistoryPage((await searchParams).page));
    return <StatusPageView page={page} history={history} />;
  }

  return (
    <main style={{ fontFamily: "sans-serif", padding: "3rem 1rem", textAlign: "center" }}>
      <h1>Status Pages</h1>
      <p style={{ color: "#666" }}>Public status pages are served at <code>/[slug]</code>.</p>
    </main>
  );
}
