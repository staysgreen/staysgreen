import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import {
  PENDING_2FA_COOKIE,
  PENDING_2FA_MAX_AGE,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
} from "@/lib/session";

export const API_BACKEND_URL = API_URL;

function cookieSecure(): boolean {
  // secure cookies require https; dev deployments over plain http opt out
  return process.env.COOKIE_SECURE !== "false" && process.env.NODE_ENV === "production";
}

function forwardedIpHeaders(clientIp?: string | null): Record<string, string> {
  return clientIp ? { "x-forwarded-for": clientIp } : {};
}

function retryAfterFromResponse(res: Response, body?: unknown): number | null {
  const header = Number(res.headers.get("retry-after"));
  const bodyRetry = Number((body as { retryAfterSeconds?: unknown } | null)?.retryAfterSeconds);
  if (Number.isFinite(header) && header > 0) return Math.ceil(header);
  if (Number.isFinite(bodyRetry) && bodyRetry > 0) return Math.ceil(bodyRetry);
  return null;
}

/** Sets the httpOnly session cookie on a successful backend login. */
export function sessionResponse(token: string): NextResponse {
  const res = NextResponse.json({ ok: true });
  setSessionCookie(res, token);
  return res;
}

/** Sets the httpOnly session cookie on any NextResponse (login + OAuth). */
export function setSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  // A completed login always retires any stale pending challenge.
  clearPendingTwoFactorCookie(res);
}

/** Stores the pending 2FA challenge token (never readable by client JS). */
export function setPendingTwoFactorCookie(
  res: NextResponse,
  token: string,
  maxAgeSeconds = PENDING_2FA_MAX_AGE,
): void {
  res.cookies.set(PENDING_2FA_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export function clearPendingTwoFactorCookie(res: NextResponse): void {
  res.cookies.set(PENDING_2FA_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: 0,
  });
}

/**
 * Forwards a public auth JSON request (forgot/reset password, verify e-mail)
 * to the API without attaching a session. Network failures surface as 502.
 * Preserves 429 + Retry-After from the shared API rate limiter.
 */
export async function forwardPublicAuth(
  path: string,
  body: unknown,
  clientIp?: string | null,
): Promise<NextResponse> {
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...forwardedIpHeaders(clientIp) },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const headers = new Headers({ "content-type": "application/json" });
    const retryAfter = res.headers.get("retry-after");
    if (retryAfter) headers.set("retry-after", retryAfter);
    return new NextResponse(res.body, { status: res.status, headers });
  } catch {
    return NextResponse.json({ error: "request_failed" }, { status: 502 });
  }
}

export type BackendLoginResult =
  | { kind: "session"; token: string }
  | { kind: "two_factor"; challengeToken: string; expiresInSeconds: number }
  | { kind: "rate_limited"; status: number; error: string; retryAfterSeconds: number | null }
  | { kind: "invalid" };

/**
 * Logs in against the API, distinguishing a full session from a pending 2FA
 * challenge and preserving rate-limit/lockout status + Retry-After.
 */
export async function backendLoginRequest(
  email: string,
  password: string,
  clientIp?: string | null,
): Promise<BackendLoginResult> {
  const res = await fetch(`${API_URL}/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", ...forwardedIpHeaders(clientIp) },
    body: JSON.stringify({ email, password }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as {
    token?: unknown;
    requiresTwoFactor?: unknown;
    challengeToken?: unknown;
    expiresInSeconds?: unknown;
    error?: unknown;
    retryAfterSeconds?: unknown;
  } | null;
  if (!res.ok) {
    if (res.status === 429 || body?.error === "too_many_attempts" || body?.error === "rate_limited") {
      return {
        kind: "rate_limited",
        status: 429,
        error: typeof body?.error === "string" ? body.error : "too_many_attempts",
        retryAfterSeconds: retryAfterFromResponse(res, body),
      };
    }
    return { kind: "invalid" };
  }
  if (body?.requiresTwoFactor === true && typeof body.challengeToken === "string") {
    return {
      kind: "two_factor",
      challengeToken: body.challengeToken,
      expiresInSeconds:
        typeof body.expiresInSeconds === "number" ? body.expiresInSeconds : PENDING_2FA_MAX_AGE,
    };
  }
  return typeof body?.token === "string" ? { kind: "session", token: body.token } : { kind: "invalid" };
}

/** Returns the session token for non-2FA logins, or null on failure/pending challenge. */
export async function backendLogin(
  email: string,
  password: string,
  clientIp?: string | null,
): Promise<string | null> {
  const result = await backendLoginRequest(email, password, clientIp);
  return result.kind === "session" ? result.token : null;
}
