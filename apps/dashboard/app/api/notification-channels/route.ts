import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

export async function GET(): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const res = await apiFetch("/v1/notification-channels");
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export async function POST(req: Request): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.text();
  const res = await apiFetch("/v1/notification-channels", { method: "POST", body });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
