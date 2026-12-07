import { NextResponse } from "next/server";
import { apiFetch, normalizeWorkspaces } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

export async function GET(): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const res = await apiFetch("/v1/workspaces");
  // The API nests each row as { workspace, role }; flatten it once here so
  // every browser-side consumer (command palette, switchers) sees Workspace[].
  if (!res.ok) {
    return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
  }
  return NextResponse.json(normalizeWorkspaces(await res.json()));
}

export async function POST(req: Request): Promise<Response> {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const res = await apiFetch("/v1/workspaces", { method: "POST", body: await req.text() });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
