import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Streams the current logo (same-origin preview; works for relative R2 proxy URLs). */
export async function GET(_req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const res = await apiFetch(`/v1/status-pages/${id}`, {});
  if (!res.ok) return NextResponse.json({ error: "not_found" }, { status: res.status });
  const page = (await res.json()) as { logoUrl?: string | null };
  if (!page.logoUrl) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const file = await apiFetch(page.logoUrl, {});
  const headers = new Headers({
    "cache-control": "no-cache",
  });
  const contentType = file.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  return new Response(file.body, { status: file.status, headers });
}

/** Uploads a logo (multipart) to the status page's branding storage. */
export async function POST(req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const res = await apiFetch(`/v1/status-pages/${id}/logo`, {
    method: "POST",
    body: await req.formData(),
  });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

/** Removes the uploaded logo. */
export async function DELETE(_req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const res = await apiFetch(`/v1/status-pages/${id}/logo`, { method: "DELETE" });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
