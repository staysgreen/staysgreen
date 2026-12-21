import { proxyAuthenticatedJson } from "@/lib/api-proxy";

/** Confirms enrollment with a 6-digit code; returns 10 recovery codes once. */
export async function POST(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  return proxyAuthenticatedJson("/v1/auth/2fa/enable", { method: "POST", body: body ?? {} });
}

export const dynamic = "force-dynamic";
