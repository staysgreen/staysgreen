import { API_URL } from "./api";

export interface PublicFeatures {
  telegram: boolean;
  email: boolean;
}

/**
 * Server-side probe of the API's public /v1/features endpoint. Used by the
 * unauthenticated auth screens (forgot password, verify e-mail) to explain
 * when SMTP is not configured. Optimistic on failure: better to let the user
 * try than to claim e-mail is disabled when the probe is unreachable.
 */
export async function getPublicFeatures(): Promise<PublicFeatures> {
  try {
    const res = await fetch(`${API_URL}/v1/features`, { cache: "no-store" });
    if (!res.ok) return { telegram: false, email: true };
    const body = (await res.json()) as Partial<PublicFeatures>;
    return { telegram: Boolean(body.telegram), email: body.email !== false };
  } catch {
    return { telegram: false, email: true };
  }
}
