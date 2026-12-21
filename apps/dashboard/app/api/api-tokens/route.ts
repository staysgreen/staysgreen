import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

export async function GET(): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const res = await apiFetch("/v1/api-tokens");
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export async function POST(req: Request): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await req.text();
  const res = await apiFetch("/v1/api-tokens", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  return new NextResponse(res.body, {
    status: res.status,
    headers: {
      "content-type": "application/json",
      ...(res.headers.get("cache-control") ? { "cache-control": res.headers.get("cache-control")! } : {}),
    },
  });
}

export const dynamic = "force-dynamic";
