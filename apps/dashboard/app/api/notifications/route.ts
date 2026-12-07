import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/**
 * Proxies the signed-in user's in-app notification feed (bell list, cursor
 * pagination). The API scopes every response to the session's user; this
 * route only forwards the query string (unread / limit / before).
 */
export async function GET(req: Request): Promise<Response> {
  if (!(await getSessionToken())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const query = new URL(req.url).searchParams.toString();
  const res = await apiFetch(`/v1/notifications${query ? `?${query}` : ""}`);
  return new NextResponse(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

export const dynamic = "force-dynamic";
