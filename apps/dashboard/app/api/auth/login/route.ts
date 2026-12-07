import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import { backendLogin, sessionResponse } from "@/lib/auth-proxy";

export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { email?: string; password?: string } | null;
  if (!body?.email || !body?.password) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const token = await backendLogin(body.email, body.password);
  if (!token) {
    return NextResponse.json({ error: "invalid_credentials" }, { status: 401 });
  }
  return sessionResponse(token);
}

export const dynamic = "force-dynamic";
