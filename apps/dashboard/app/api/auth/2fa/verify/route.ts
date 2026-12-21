import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import { sessionResponse } from "@/lib/auth-proxy";
import { getPendingTwoFactorToken } from "@/lib/session";
import { resolveForwardedClientIp } from "@/lib/security";

/**
 * Completes a pending 2FA login challenge. The challenge token lives in an
 * httpOnly cookie; the browser only submits the 6-digit / recovery code.
 * Success swaps the pending cookie for the real session cookie.
 */
export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { code?: string } | null;
  if (!body?.code) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const challengeToken = await getPendingTwoFactorToken();
  if (!challengeToken) {
    return NextResponse.json({ error: "challenge_missing" }, { status: 400 });
  }

  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const clientIp = resolveForwardedClientIp(req.headers);
    if (clientIp) headers["x-forwarded-for"] = clientIp;
    const res = await fetch(`${API_URL}/v1/auth/2fa/verify`, {
      method: "POST",
      headers,
      body: JSON.stringify({ challengeToken, code: body.code }),
      cache: "no-store",
    });
    const payload = (await res.json().catch(() => null)) as
      | { token?: unknown; error?: unknown; attemptsRemaining?: unknown; retryAfterSeconds?: unknown }
      | null;
    if (!res.ok) {
      const outHeaders = new Headers();
      const retryAfter = res.headers.get("retry-after");
      if (retryAfter) outHeaders.set("retry-after", retryAfter);
      return NextResponse.json(
        {
          error: typeof payload?.error === "string" ? payload.error : "invalid_code",
          ...(typeof payload?.attemptsRemaining === "number"
            ? { attemptsRemaining: payload.attemptsRemaining }
            : {}),
          ...(payload?.error === "rate_limited" ? { retryAfterSeconds: Number(retryAfter) || undefined } : {}),
        },
        { status: res.status, headers: outHeaders },
      );
    }
    if (typeof payload?.token !== "string") {
      return NextResponse.json({ error: "login_failed" }, { status: 500 });
    }
    return sessionResponse(payload.token);
  } catch {
    return NextResponse.json({ error: "login_failed" }, { status: 500 });
  }
}

export const dynamic = "force-dynamic";
