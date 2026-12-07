import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string; memberUserId: string }>;
}

export async function PATCH(req: Request, { params }: RouteParams): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, memberUserId } = await params;
  const body = await req.json().catch(() => null);
  const res = await apiFetch(`/v1/workspaces/${id}/members/${memberUserId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export async function DELETE(_req: Request, { params }: RouteParams): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, memberUserId } = await params;
  const res = await apiFetch(`/v1/workspaces/${id}/members/${memberUserId}`, { method: "DELETE" });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
