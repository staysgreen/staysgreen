import { headers } from "next/headers";
import { fetchPublicFeedRss, resolveHostToSlug } from "../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * RSS 2.0 feed at the root path — the custom-domain equivalent of
 * /:slug/feed.xml. The host is resolved to a page via the API's public
 * domain lookup; primary hosts (no page) get a 404.
 */
export async function GET() {
  const host = (await headers()).get("host");
  const slug = await resolveHostToSlug(host);
  if (!slug) {
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }
  const xml = await fetchPublicFeedRss(slug);
  if (!xml) {
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }
  return new Response(xml, {
    status: 200,
    headers: { "content-type": "application/rss+xml; charset=utf-8" },
  });
}
