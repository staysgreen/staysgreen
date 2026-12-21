import { NextResponse } from "next/server";
import {
  backendLoginRequest,
  sessionResponse,
  setPendingTwoFactorCookie,
} from "@/lib/auth-proxy";
import { resolveForwardedClientIp } from "@/lib/security";

export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { email?: string; password?: string } | null;
  if (!body?.email || !body?.password) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const result = await backendLoginRequest(
    body.email,
    body.password,
    resolveForwardedClientIp(req.headers),
  );
  if (result.kind === "invalid") {
    return NextResponse.json({ error: "invalid_credentials" }, { status: 401 });
  }
  if (result.kind === "rate_limited") {
    const headers = new Headers();
    if (result.retryAfterSeconds) headers.set("retry-after", String(result.retryAfterSeconds));
    return NextResponse.json(
      { error: "too_many_attempts", retryAfterSeconds: result.retryAfterSeconds },
      { status: 429, headers },
    );
  }
  if (result.kind === "two_factor") {
    const res = NextResponse.json({
      ok: true,
      requiresTwoFactor: true,
      expiresInSeconds: result.expiresInSeconds,
    });
    setPendingTwoFactorCookie(res, result.challengeToken, result.expiresInSeconds);
    return res;
  }
  return sessionResponse(result.token);
}

export const dynamic = "force-dynamic";
