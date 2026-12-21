/**
 * Shared response headers for the public status-page syndication feeds
 * (RSS 2.0 + Atom 1.0). Mirrors the API's feed headers: explicit XML content
 * type, short edge/browser caching and a permissive CORS header so browsers
 * and embedded widgets can fetch the feed.
 */

export const RSS_CONTENT_TYPE = "application/rss+xml; charset=utf-8";
export const ATOM_CONTENT_TYPE = "application/atom+xml; charset=utf-8";

export function feedHeaders(contentType: string): Record<string, string> {
  return {
    "content-type": contentType,
    "cache-control": "public, max-age=60",
    "access-control-allow-origin": "*",
  };
}

/** Wraps proxied feed XML; null (unknown page/API down) becomes a 404. */
export function feedResponse(xml: string | null, contentType: string): Response {
  if (!xml) {
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }
  return new Response(xml, { status: 200, headers: feedHeaders(contentType) });
}
