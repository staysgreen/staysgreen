import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/** Proxies POST /v1/monitors/import (bulk JSON, max 100 entries). */
export async function POST(req: Request): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.text();
  const res = await apiFetch("/v1/monitors/import", {
    method: "POST",
    body,
  });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
