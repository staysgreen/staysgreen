import { fetchPublicFeedRss } from "../../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * RSS 2.0 feed for /:slug — proxied from the API's
 * GET /v1/public/status-pages/:slug/feed (404 passthrough for unknown slugs).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const xml = await fetchPublicFeedRss(slug);
  if (!xml) {
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }
  return new Response(xml, {
    status: 200,
    headers: { "content-type": "application/rss+xml; charset=utf-8" },
  });
}
