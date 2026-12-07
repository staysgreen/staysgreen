import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/** Proxies GET /v1/monitors/export (bulk JSON download). */
export async function GET(): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const res = await apiFetch("/v1/monitors/export");
  if (!res.ok) {
    return NextResponse.json({ error: "export_failed" }, { status: res.status });
  }
  const headers = new Headers({
    "content-type": res.headers.get("content-type") ?? "application/json",
  });
  const disposition = res.headers.get("content-disposition");
  if (disposition) headers.set("content-disposition", disposition);
  return new NextResponse(res.body, { status: 200, headers });
}

export const dynamic = "force-dynamic";
