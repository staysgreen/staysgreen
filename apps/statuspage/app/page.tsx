import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import {
  fetchPublicHistory,
  fetchPublicPage,
  isPrimaryHost,
  parseHistoryPage,
  resolveHostToSlug,
  StatusPageView,
} from "./view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Status pages",
};

/**
 * Root of the statuspage app.
 *
 * - On the primary hosts (env PRIMARY_STATUSPAGE_DOMAINS): landing placeholder.
 * - On any other host: treated as a custom domain — resolved via the API's
 *   public domain lookup (DNS-verified domains only) and renders that page.
 *   An unverified or unknown custom host returns 404 (custom not-found screen)
 *   instead of falling back to the primary-host landing placeholder.
 */
export default async function StatusHome({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const host = (await headers()).get("host");

  if (!host || isPrimaryHost(host)) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        style={{ fontFamily: "sans-serif", padding: "3rem 1rem", textAlign: "center" }}
      >
        <h1>Status Pages</h1>
        <p style={{ color: "#525e70" }}>Public status pages are served at <code>/[slug]</code>.</p>
      </main>
    );
  }

  const slug = await resolveHostToSlug(host);
  if (!slug) notFound();

  const page = await fetchPublicPage(slug);
  if (!page) notFound();
  const history = await fetchPublicHistory(slug, parseHistoryPage((await searchParams).page));
  return <StatusPageView page={page} history={history} basePath="" />;
}
