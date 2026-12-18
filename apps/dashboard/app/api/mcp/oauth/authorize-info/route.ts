import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

export async function GET(req: Request): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const search = new URL(req.url).search;
  const res = await apiFetch(`/v1/mcp/oauth/authorize-info${search}`);
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
