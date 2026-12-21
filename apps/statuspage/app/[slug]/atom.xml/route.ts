import { ATOM_CONTENT_TYPE, feedResponse } from "../../feeds";
import { fetchPublicFeedAtom } from "../../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Atom 1.0 feed for /:slug — proxied from the API's
 * GET /v1/public/status-pages/:slug/atom (404 passthrough for unknown slugs).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const xml = await fetchPublicFeedAtom(slug);
  return feedResponse(xml, ATOM_CONTENT_TYPE);
}
