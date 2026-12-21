import { NextResponse } from "next/server";
import { clearPendingTwoFactorCookie } from "@/lib/auth-proxy";

/** Cancels a pending 2FA login challenge ("back to sign in"). */
export async function DELETE(): Promise<Response> {
  const res = NextResponse.json({ ok: true });
  clearPendingTwoFactorCookie(res);
  return res;
}

export const dynamic = "force-dynamic";
