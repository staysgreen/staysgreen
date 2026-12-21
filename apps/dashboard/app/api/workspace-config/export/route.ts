import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/** Proxies GET /v1/workspace-config/export (JSON download, redacted by default). */
export async function GET(req: Request): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const includeSecrets = new URL(req.url).searchParams.get("includeSecrets") === "true";
  const res = await apiFetch(
    `/v1/workspace-config/export${includeSecrets ? "?includeSecrets=true" : ""}`,
  );
  if (!res.ok) {
    return new NextResponse(res.body, {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
    });
  }
  const headers = new Headers({
    "content-type": res.headers.get("content-type") ?? "application/json",
  });
  const disposition = res.headers.get("content-disposition");
  if (disposition) headers.set("content-disposition", disposition);
  return new NextResponse(res.body, { status: 200, headers });
}

export const dynamic = "force-dynamic";
