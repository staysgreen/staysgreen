import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/** Updates the signed-in user's display name. */
export async function PATCH(req: Request): Promise<Response> {
  if (!(await getSessionToken())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const res = await apiFetch("/v1/auth/me", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}

export const dynamic = "force-dynamic";
