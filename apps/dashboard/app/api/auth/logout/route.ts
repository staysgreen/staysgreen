import { NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/**
 * HTML form post target: revoke the server-side session first, then clear the
 * cookie and redirect. The local logout must still work if the API is down.
 */
export async function POST(): Promise<Response> {
  try {
    if (await getSessionToken()) {
      await apiFetch("/v1/auth/logout", { method: "POST" });
    }
  } catch {
    // best effort — the cookie is cleared below regardless
  }
  const res = new NextResponse(null, { status: 303 });
  res.headers.set("Location", "/login");
  res.cookies.set("mos_session", "", { path: "/", maxAge: 0 });
  return res;
}
