import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/** Proxies "mark all notifications read" for the signed-in user. */
export async function POST(): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const res = await apiFetch("/v1/notifications/read-all", { method: "POST" });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
