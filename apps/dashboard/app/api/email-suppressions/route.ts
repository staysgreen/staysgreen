import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

export async function GET(req: Request): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const search = new URL(req.url).search;
  const res = await apiFetch(`/v1/email-suppressions${search}`);
  return new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}

export async function POST(req: Request): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const res = await apiFetch("/v1/email-suppressions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: await req.text(),
  });
  return new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}

export const dynamic = "force-dynamic";
