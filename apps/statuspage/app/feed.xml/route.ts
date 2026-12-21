import { headers } from "next/headers";
import { RSS_CONTENT_TYPE, feedResponse } from "../feeds";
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
    return feedResponse(null, RSS_CONTENT_TYPE);
  }
  const xml = await fetchPublicFeedRss(slug);
  return feedResponse(xml, RSS_CONTENT_TYPE);
}
