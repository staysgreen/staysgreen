import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const search = new URL(req.url).search;
  const res = await apiFetch(
    `/v1/status-pages/${encodeURIComponent(id)}/subscribers/export${search}`,
  );
  if (!res.ok) {
    return new NextResponse(res.body, {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
    });
  }
  const headers = new Headers({
    "content-type": res.headers.get("content-type") ?? "text/csv; charset=utf-8",
  });
  const disposition = res.headers.get("content-disposition");
  if (disposition) headers.set("content-disposition", disposition);
  return new NextResponse(res.body, { status: 200, headers });
}

export const dynamic = "force-dynamic";
