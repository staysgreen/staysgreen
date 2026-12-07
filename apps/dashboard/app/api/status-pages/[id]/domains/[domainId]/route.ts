import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string; domainId: string }>;
}

export async function DELETE(_req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, domainId } = await params;
  const res = await apiFetch(`/v1/status-pages/${id}/domains/${domainId}`, { method: "DELETE" });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export async function POST(_req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, domainId } = await params;
  const res = await apiFetch(`/v1/status-pages/${id}/domains/${domainId}/verify`, { method: "POST" });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
