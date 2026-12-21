import { notFound } from "next/navigation";
import { PostmortemArticle } from "../../../postmortem-view";
import { fetchPublicPostmortem } from "../../../view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function StatusPagePostmortem({
  params,
}: {
  params: Promise<{ slug: string; incidentId: string }>;
}) {
  const { slug, incidentId } = await params;
  const postmortem = await fetchPublicPostmortem(slug, incidentId);
  if (!postmortem) notFound();
  return (
    <PostmortemArticle
      postmortem={postmortem}
      backHref={`/${encodeURIComponent(slug)}`}
    />
  );
}
