import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import { backendLogin, sessionResponse } from "@/lib/auth-proxy";

export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as
    | { email?: string; password?: string; name?: string }
    | null;
  if (!body?.email || !body?.password) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const registerRes = await fetch(`${API_URL}/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  if (!registerRes.ok) {
    const err = (await registerRes.json().catch(() => ({}))) as { error?: string };
    return NextResponse.json({ error: err.error ?? "register_failed" }, { status: registerRes.status });
  }

  // auto-login after successful registration
  const token = await backendLogin(body.email, body.password);
  if (!token) {
    return NextResponse.json({ error: "login_failed_after_register" }, { status: 500 });
  }
  return sessionResponse(token);
}

export const dynamic = "force-dynamic";
