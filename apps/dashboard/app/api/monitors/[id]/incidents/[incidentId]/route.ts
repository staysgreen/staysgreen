import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string; incidentId: string }>;
}

export async function GET(_req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, incidentId } = await params;

  const res = await apiFetch(`/v1/monitors/${id}/incidents/${incidentId}`);
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export async function PATCH(req: Request, { params }: RouteParams): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, incidentId } = await params;

  const body = await req.text();
  const res = await apiFetch(`/v1/monitors/${id}/incidents/${incidentId}`, {
    method: "PATCH",
    body,
  });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
