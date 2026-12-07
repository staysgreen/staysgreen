import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string; groupId: string }>;
}

export async function PATCH(req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, groupId } = await params;
  const res = await apiFetch(`/v1/status-pages/${id}/groups/${groupId}`, {
    method: "PATCH",
    body: await req.text(),
  });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export async function DELETE(_req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, groupId } = await params;
  const res = await apiFetch(`/v1/status-pages/${id}/groups/${groupId}`, {
    method: "DELETE",
  });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
