import { fetchPublicBadgeSvg } from "../../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Embeddable SVG status badge for /:slug — proxied from the API's
 * GET /v1/public/status-pages/:slug/badge.svg (404 passthrough for unknown
 * slugs). Query options (?style=&uptime=) are forwarded to the API.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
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
