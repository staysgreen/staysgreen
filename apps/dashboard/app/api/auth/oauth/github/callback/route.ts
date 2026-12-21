import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import { setPendingTwoFactorCookie, setSessionCookie } from "@/lib/auth-proxy";

/**
 * OAuth landing route on the dashboard. The API callback redirects here with
 * either a one-hop JWT (no 2FA) or a pending 2FA challenge token. Tokens are
 * validated against the API before swapping for the httpOnly session cookie;
 * challenge tokens move into the short-lived httpOnly challenge cookie and
 * land on the 2FA step without issuing a session.
 */
export async function GET(req: Request): Promise<Response> {
  // Next normalizes req.url to its own origin (e.g. localhost) — build the
  // redirect from the browser's actual host so the session cookie matches.
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  const origin = `${proto}://${host}`;
  const login = (error: string) => NextResponse.redirect(new URL(`/login?error=${error}`, origin));

  const params = new URL(req.url).searchParams;
  const challenge = params.get("challenge");
  if (challenge) {
    if (challenge.length < 16) return login("oauth_failed");
    const redirect = NextResponse.redirect(new URL("/login/2fa", origin));
    setPendingTwoFactorCookie(redirect, challenge);
    return redirect;
  }

  const token = params.get("token");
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
