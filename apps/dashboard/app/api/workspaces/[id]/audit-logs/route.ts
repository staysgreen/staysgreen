import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * Proxies the admin-only audit feed for the Activity card's "Load more"
 * (cursor pagination). The API enforces owner/admin; this route only
 * forwards the query string.
 */
export async function GET(req: Request, { params }: RouteParams): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const query = new URL(req.url).searchParams.toString();
  const res = await apiFetch(`/v1/workspaces/${id}/audit-logs${query ? `?${query}` : ""}`);
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
