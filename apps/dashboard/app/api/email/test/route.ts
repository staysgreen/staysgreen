import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

export async function POST(): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const res = await apiFetch("/v1/email/test", { method: "POST" });
  return new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}

export const dynamic = "force-dynamic";
