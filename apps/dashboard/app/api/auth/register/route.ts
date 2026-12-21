import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import { backendLogin, sessionResponse } from "@/lib/auth-proxy";
import { resolveForwardedClientIp } from "@/lib/security";

export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as
    | { email?: string; password?: string; name?: string }
    | null;
  if (!body?.email || !body?.password) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const clientIp = resolveForwardedClientIp(req.headers);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (clientIp) headers["x-forwarded-for"] = clientIp;
  const registerRes = await fetch(`${API_URL}/v1/auth/register`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    cache: "no-store",
  });

  if (!registerRes.ok) {
    const err = (await registerRes.json().catch(() => ({}))) as { error?: string };
    const rateHeaders = new Headers();
    const retryAfter = registerRes.headers.get("retry-after");
    if (retryAfter) rateHeaders.set("retry-after", retryAfter);
    return NextResponse.json(
      { error: err.error ?? "register_failed" },
      { status: registerRes.status, headers: rateHeaders },
    );
  }

  // auto-login after successful registration
  const token = await backendLogin(body.email, body.password, clientIp);
  if (!token) {
    return NextResponse.json({ error: "login_failed_after_register" }, { status: 500 });
  }
  return sessionResponse(token);
}

export const dynamic = "force-dynamic";
