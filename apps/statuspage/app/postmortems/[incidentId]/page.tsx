import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PostmortemArticle } from "../../postmortem-view";
import { fetchPublicPostmortem, resolveHostToSlug } from "../../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Custom-domain postmortem page at /postmortems/:incidentId (host → slug). */
export default async function CustomDomainPostmortem({
  params,
}: {
  params: Promise<{ incidentId: string }>;
}) {
  const host = (await headers()).get("host");
  const slug = await resolveHostToSlug(host);
  if (!slug) notFound();
  const { incidentId } = await params;
  const postmortem = await fetchPublicPostmortem(slug, incidentId);
  if (!postmortem) notFound();
  return <PostmortemArticle postmortem={postmortem} backHref="/" />;
}
