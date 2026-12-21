import { proxyAuthenticatedJson } from "@/lib/api-proxy";

/** Two-factor enrollment status for the signed-in account. */
export async function GET(): Promise<Response> {
  return proxyAuthenticatedJson("/v1/auth/2fa/status");
}

export const dynamic = "force-dynamic";
