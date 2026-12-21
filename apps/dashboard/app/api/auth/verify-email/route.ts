import { forwardPublicAuth } from "@/lib/auth-proxy";
import { resolveForwardedClientIp } from "@/lib/security";

/** Public proxy for POST /v1/auth/verify-email (single-use token from the e-mail link). */
export async function POST(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  return forwardPublicAuth("/v1/auth/verify-email", body, resolveForwardedClientIp(req.headers));
}

export const dynamic = "force-dynamic";
