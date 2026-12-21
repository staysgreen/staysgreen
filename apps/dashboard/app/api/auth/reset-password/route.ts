import { forwardPublicAuth } from "@/lib/auth-proxy";

/** Public proxy for POST /v1/auth/reset-password (token + new password). */
export async function POST(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  return forwardPublicAuth("/v1/auth/reset-password", body);
}

export const dynamic = "force-dynamic";
