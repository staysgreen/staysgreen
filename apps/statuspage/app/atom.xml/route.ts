import { headers } from "next/headers";
import { ATOM_CONTENT_TYPE, feedResponse } from "../feeds";
import { fetchPublicFeedAtom, resolveHostToSlug } from "../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Atom 1.0 feed at the root path — the custom-domain equivalent of
 * /:slug/atom.xml. The host is resolved to a page via the API's public
 * domain lookup; primary hosts (no page) get a 404.
 */
export async function GET() {
  const host = (await headers()).get("host");
  const slug = await resolveHostToSlug(host);
  if (!slug) {
    return feedResponse(null, ATOM_CONTENT_TYPE);
  }
  const xml = await fetchPublicFeedAtom(slug);
  return feedResponse(xml, ATOM_CONTENT_TYPE);
}
