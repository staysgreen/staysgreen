import { cache } from "react";
import { apiFetch } from "./api";
import { getSessionToken } from "./session";

export interface AccountProfile {
  id: string;
  email: string;
  name: string | null;
  hasPassword: boolean;
  emailVerified: boolean;
}

/**
 * The signed-in user, independent of the active workspace. Cached per request
 * so the account layout and page don't hit /v1/auth/me twice.
 */
export const getAccountProfile = cache(async (): Promise<AccountProfile | null> => {
  if (!(await getSessionToken())) return null;
  const res = await apiFetch("/v1/auth/me");
  if (!res.ok) return null;
  const body = (await res.json()) as Partial<AccountProfile>;
  if (typeof body.id !== "string" || typeof body.email !== "string") return null;
  return {
    id: body.id,
    email: body.email,
    name: body.name ?? null,
    hasPassword: Boolean(body.hasPassword),
    emailVerified: Boolean(body.emailVerified),
  };
});
