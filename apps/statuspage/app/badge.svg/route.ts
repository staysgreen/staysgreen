import { headers } from "next/headers";
import { fetchPublicBadgeSvg, resolveHostToSlug } from "../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Embeddable SVG status badge at the root path — the custom-domain
 * equivalent of /:slug/badge.svg. The host is resolved to a page via the
 * API's public domain lookup; primary hosts (no page) get a 404. Query
 * options (?style=&uptime=) are forwarded to the API.
 */
export async function GET(request: Request) {
  const host = (await headers()).get("host");
  const slug = await resolveHostToSlug(host);
  if (!slug) {
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }
  const svg = await fetchPublicBadgeSvg(slug, new URL(request.url).search);
  if (!svg) {
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }
  return new Response(svg, {
    status: 200,
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}
