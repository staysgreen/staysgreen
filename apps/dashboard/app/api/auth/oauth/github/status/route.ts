import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";

/**
 * Feature probe for the login page: forwards the API's OAuth status so the
 * "Continue with GitHub" button is only rendered when the self-hosted API has
 * GITHUB_CLIENT_ID/SECRET configured. Any failure = feature off (graceful).
 */
export async function GET(): Promise<Response> {
  try {
    const res = await fetch(`${API_URL}/v1/auth/oauth/github/status`, { cache: "no-store" });
    if (!res.ok) return NextResponse.json({ enabled: false });
    return new NextResponse(res.body, { status: 200, headers: { "content-type": "application/json" } });
  } catch {
    return NextResponse.json({ enabled: false });
  }
}

export const dynamic = "force-dynamic";
