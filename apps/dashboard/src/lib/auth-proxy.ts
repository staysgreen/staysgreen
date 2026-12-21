import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import { SESSION_COOKIE, SESSION_MAX_AGE } from "@/lib/session";

export const API_BACKEND_URL = API_URL;

/** Sets the httpOnly session cookie on a successful backend login. */
export function sessionResponse(token: string): NextResponse {
  const res = NextResponse.json({ ok: true });
  setSessionCookie(res, token);
  return res;
}

/** Sets the httpOnly session cookie on any NextResponse (login + OAuth). */
export function setSessionCookie(res: NextResponse, token: string): void {
  // secure cookies require https; dev deployments over plain http opt out
  const secure = process.env.COOKIE_SECURE !== "false" && process.env.NODE_ENV === "production";
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}

/**
 * Forwards a public auth JSON request (forgot/reset password, verify e-mail)
 * to the API without attaching a session. Network failures surface as 502.
 */
export async function forwardPublicAuth(path: string, body: unknown): Promise<NextResponse> {
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    return new NextResponse(res.body, {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  } catch {
    return NextResponse.json({ error: "request_failed" }, { status: 502 });
  }
}

export async function backendLogin(email: string, password: string): Promise<string | null> {
  const res = await fetch(`${API_URL}/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
    cache: "no-store",
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { token?: string };
  return body.token ?? null;
}
