import { cookies } from "next/headers";

export const SESSION_COOKIE = "mos_session";
export const WORKSPACE_COOKIE = "mos_workspace";
/** Pending two-factor login challenge (httpOnly, short-lived, single-use). */
export const PENDING_2FA_COOKIE = "mos_2fa";
export const PENDING_2FA_MAX_AGE = 5 * 60;
export const SESSION_MAX_AGE = 7 * 24 * 3600;

export async function getSessionToken(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(SESSION_COOKIE)?.value ?? null;
}

export async function getPendingTwoFactorToken(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(PENDING_2FA_COOKIE)?.value ?? null;
}

export async function getWorkspaceId(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(WORKSPACE_COOKIE)?.value ?? null;
}
