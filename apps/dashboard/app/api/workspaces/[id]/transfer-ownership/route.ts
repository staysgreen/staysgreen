import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Transfers ownership to another member (owner only). */
export async function POST(req: Request, { params }: RouteParams): Promise<Response> {
  if (!(await getSessionToken())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const res = await apiFetch(`/v1/workspaces/${id}/transfer-ownership`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}

export const dynamic = "force-dynamic";
