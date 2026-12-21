import { forwardPublicAuth } from "@/lib/auth-proxy";
import { resolveForwardedClientIp } from "@/lib/security";

/** Public proxy for POST /v1/auth/forgot-password (generic 202 semantics live in the API). */
export async function POST(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  return forwardPublicAuth("/v1/auth/forgot-password", body, resolveForwardedClientIp(req.headers));
}

export const dynamic = "force-dynamic";
