import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Revokes one of the account's other sessions. */
export async function DELETE(_req: Request, { params }: RouteParams): Promise<Response> {
  if (!(await getSessionToken())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const res = await apiFetch(`/v1/auth/sessions/${id}`, { method: "DELETE" });
  return new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}

export const dynamic = "force-dynamic";
