import { cookies } from "next/headers";

export const SESSION_COOKIE = "mos_session";
export const WORKSPACE_COOKIE = "mos_workspace";
export const SESSION_MAX_AGE = 7 * 24 * 3600;

export async function getSessionToken(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(SESSION_COOKIE)?.value ?? null;
}

export async function getWorkspaceId(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(WORKSPACE_COOKIE)?.value ?? null;
}
