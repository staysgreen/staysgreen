import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import { setSessionCookie } from "@/lib/auth-proxy";

/**
 * OAuth landing route on the dashboard. The API callback redirects here with
 * a one-hop JWT in the query; we validate it against the API (it must resolve
 * to a real session) before swapping it for the httpOnly session cookie.
 */
export async function GET(req: Request): Promise<Response> {
  // Next normalizes req.url to its own origin (e.g. localhost) — build the
  // redirect from the browser's actual host so the session cookie matches.
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  const origin = `${proto}://${host}`;
  const login = (error: string) => NextResponse.redirect(new URL(`/login?error=${error}`, origin));

  const token = new URL(req.url).searchParams.get("token");
  if (!token) return login("oauth_failed");

  // confirm the token is a live session before trusting it
  const res = await fetch(`${API_URL}/v1/auth/me`, {
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
  }).catch(() => null);
  if (!res?.ok) return login("oauth_failed");

  const redirect = NextResponse.redirect(new URL("/", origin));
  setSessionCookie(redirect, token);
  return redirect;
}

export const dynamic = "force-dynamic";
