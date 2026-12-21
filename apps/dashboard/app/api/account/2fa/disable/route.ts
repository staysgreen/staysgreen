import { proxyAuthenticatedJson } from "@/lib/api-proxy";

/** Disables 2FA after proving the current password or a TOTP/recovery code. */
export async function POST(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  return proxyAuthenticatedJson("/v1/auth/2fa/disable", { method: "POST", body: body ?? {} });
}

export const dynamic = "force-dynamic";
