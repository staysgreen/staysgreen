import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { WORKSPACE_COOKIE, SESSION_MAX_AGE } from "@/lib/session";

export async function POST(req: Request): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const res = await apiFetch("/v1/invites/accept", { method: "POST", body: await req.text() });
  const body = (await res.json().catch(() => ({}))) as { workspaceId?: string };

  const next = new NextResponse(JSON.stringify(body), {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
  // on success, switch the user's context to the joined workspace
  if (res.ok && body.workspaceId) {
    next.cookies.set(WORKSPACE_COOKIE, body.workspaceId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.COOKIE_SECURE !== "false" && process.env.NODE_ENV === "production",
      path: "/",
      maxAge: SESSION_MAX_AGE,
    });
  }
  return next;
}

export const dynamic = "force-dynamic";
