import { proxyAuthenticatedJson } from "@/lib/api-proxy";

/** Replaces all recovery codes after proof of identity; shows the new set once. */
export async function POST(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  return proxyAuthenticatedJson("/v1/auth/2fa/recovery-codes/regenerate", {
    method: "POST",
    body: body ?? {},
  });
}

export const dynamic = "force-dynamic";
