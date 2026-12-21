import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/** Proxies POST /v1/workspace-config/import (?dryRun=true for previews). */
export async function POST(req: Request): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const dryRun = new URL(req.url).searchParams.get("dryRun") === "true";
  const body = await req.text();
  const res = await apiFetch(
    `/v1/workspace-config/import${dryRun ? "?dryRun=true" : ""}`,
    { method: "POST", body },
  );
  return new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
  });
}

export const dynamic = "force-dynamic";
