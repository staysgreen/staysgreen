import { NextResponse } from "next/server";
import { getSessionToken, SESSION_MAX_AGE, WORKSPACE_COOKIE } from "@/lib/session";

/** Stores the workspace selection preference (a plain hint cookie). */
export async function POST(req: Request): Promise<Response> {
  if (!(await getSessionToken())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = (await req.json().catch(() => null)) as { workspaceId?: string } | null;
  if (!body?.workspaceId) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(WORKSPACE_COOKIE, body.workspaceId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE !== "false" && process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  return res;
}

export const dynamic = "force-dynamic";
