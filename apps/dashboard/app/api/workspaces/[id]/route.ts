import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Single workspace (settings incl. weekly digest fields). */
export async function GET(_req: Request, { params }: RouteParams): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const res = await apiFetch(`/v1/workspaces/${id}`);
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

/** Workspace settings such as digest and retention (owner/admin enforced by the API). */
export async function PATCH(req: Request, { params }: RouteParams): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const res = await apiFetch(`/v1/workspaces/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

/** Deletes a workspace (owner only; name confirmation enforced by the API). */
export async function DELETE(req: Request, { params }: RouteParams): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const res = await apiFetch(`/v1/workspaces/${id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const out = new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
  // The deleted workspace was necessarily the active one (Settings is scoped
  // to it); drop the stale cookie so the next request falls back cleanly.
  if (res.ok) out.cookies.delete("mos_workspace");
  return out;
}

export const dynamic = "force-dynamic";
