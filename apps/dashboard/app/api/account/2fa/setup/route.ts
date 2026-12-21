import { proxyAuthenticatedJson } from "@/lib/api-proxy";

/** Generates a fresh TOTP secret + QR URI (stored pending until confirmed). */
export async function POST(): Promise<Response> {
  return proxyAuthenticatedJson("/v1/auth/2fa/setup", { method: "POST" });
}

export const dynamic = "force-dynamic";
