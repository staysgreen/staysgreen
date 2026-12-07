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
