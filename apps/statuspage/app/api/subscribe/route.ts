import { NextResponse } from "next/server";
import { resolveForwardedClientIp } from "../../security";

const API_URL = process.env.API_URL ?? "http://localhost:3000";

/**
 * Same-origin proxy for the public subscribe endpoint. Keeps the browser
 * talking to the statuspage origin; the API applies the shared Postgres
 * rate limit and forwards Retry-After on 429.
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const slug = typeof (body as { slug?: unknown })?.slug === "string" ? (body as { slug: string }).slug : null;
  const email = typeof (body as { email?: unknown })?.email === "string" ? (body as { email: string }).email : null;
  if (!slug || !email) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const headers: Record<string, string> = { "content-type": "application/json" };
  const clientIp = resolveForwardedClientIp(req.headers);
  if (clientIp) headers["x-forwarded-for"] = clientIp;

  try {
    const res = await fetch(`${API_URL}/v1/public/status-pages/${encodeURIComponent(slug)}/subscribe`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email }),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const outHeaders = new Headers();
    const retryAfter = res.headers.get("retry-after");
    if (retryAfter) outHeaders.set("retry-after", retryAfter);
    return NextResponse.json(json, { status: res.status, headers: outHeaders });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 502 });
  }
}
