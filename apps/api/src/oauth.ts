/**
 * Optional OAuth login. GitHub only for now, but the shape is
 * provider-extensible: a provider contributes (a) an authorize URL builder and
 * (b) a code → account exchange; the user/workspace/JWT handling in app.ts is
 * provider-agnostic.
 *
 * Feature gate: GITHUB_CLIENT_ID + GITHUB_CLIENT_SECRET must both be set.
 * Unset (the self-host default) = the whole feature is off: /status reports
 * { enabled: false }, and the authorize/callback routes 404 with
 * `oauth_disabled`.
 *
 * CSRF protection: the state is a short-lived HMAC-signed token
 * (`<nonce>.<exp>.<hmac>`, 10 min) created by GET /v1/auth/oauth/github and
 * stored twice — as an httpOnly cookie on the API origin *and* in the
 * authorize URL. The callback requires both copies to exist, match and verify
 * (signature + expiry), so a forged or replayed state is rejected. No state
 * table is needed.
 *
 * Account linking: an existing account with the same (lowercased) e-mail is
 * logged into directly — no silent password change, the stored passwordHash is
 * left untouched. New GitHub users get passwordHash = null and the same
 * self-healing personal workspace as password registrations.
 *
 * E-mail trust: the primary *verified* address from GitHub's `/user/emails`
 * endpoint is trusted (`emailVerified: true`) and new OAuth signups are marked
 * verified without a confirmation round-trip. The profile `email` fallback is
 * not proven verified (`emailVerified: false`), so those signups stay
 * unverified and receive a verification e-mail when SMTP is configured.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export interface OAuthConfig {
  github: { clientId: string; clientSecret: string } | null;
  /** Public base URL of this API — GitHub redirects back to
   *  `${redirectBase}/v1/auth/oauth/github/callback`. */
  redirectBase: string;
  /** Browser-facing dashboard base for the post-OAuth redirect. */
  dashboardUrl: string;
}

export const OAUTH_STATE_COOKIE = "mos_oauth_state";
/** State lifetime: the user must complete the GitHub round-trip within this. */
export const OAUTH_STATE_TTL_SECONDS = 600;
export const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
export const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
export const GITHUB_USER_URL = "https://api.github.com/user";
export const GITHUB_USER_EMAILS_URL = "https://api.github.com/user/emails";
export const GITHUB_SCOPE = "read:user user:email";

/** True when the GitHub OAuth feature is configured. */
export function githubEnabled(cfg: OAuthConfig): boolean {
  return cfg.github !== null;
}

/** OAuth routes live on the API, so the browser needs an absolute link. */
export function authorizeEntryPoint(cfg: OAuthConfig): string {
  return `${cfg.redirectBase.replace(/\/+$/, "")}/v1/auth/oauth/github`;
}

/**
 * Signed CSRF state: `<nonce>.<exp-epoch-seconds>.<hmac-sha256>`. Verified
 * structurally (no storage); expiry is part of the signed payload.
 */
export function createState(jwtSecret: string, now = Date.now()): string {
  const nonce = randomBytes(16).toString("hex");
  const exp = Math.floor(now / 1000) + OAUTH_STATE_TTL_SECONDS;
  const payload = `${nonce}.${exp}`;
  return `${payload}.${hmac(payload, jwtSecret)}`;
}

/** Returns true only for a well-formed, unexpired, correctly signed token. */
export function verifyState(token: string | undefined, jwtSecret: string, now = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [nonce, exp, sig] = parts;
  if (!nonce || !exp || !sig) return false;
  const expAt = Number(exp);
  if (!Number.isInteger(expAt) || expAt * 1000 < now) return false;
  const expected = hmac(`${nonce}.${exp}`, jwtSecret);
  if (sig.length !== expected.length || !/^[0-9a-f]+$/.test(sig)) return false;
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(sig, "hex"));
}

function hmac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/** GitHub authorize URL with the exact scope we need (no repo access). */
export function buildAuthorizeUrl(cfg: OAuthConfig, state: string): string {
  const url = new URL(GITHUB_AUTHORIZE_URL);
  url.searchParams.set("client_id", cfg.github!.clientId);
  url.searchParams.set("redirect_uri", `${cfg.redirectBase.replace(/\/+$/, "")}/v1/auth/oauth/github/callback`);
  url.searchParams.set("scope", GITHUB_SCOPE);
  url.searchParams.set("state", state);
  return url.toString();
}

export interface GithubAccount {
  email: string;
  name: string | null;
  /** True when the address came from GitHub's primary+verified list. */
  emailVerified: boolean;
}

/**
 * Exchanges the OAuth code for an access token (server-side; the client secret
 * never leaves the API). Returns null on any GitHub-side rejection.
 */
export async function exchangeCode(cfg: OAuthConfig, code: string): Promise<string | null> {
  try {
    const res = await fetch(GITHUB_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        client_id: cfg.github!.clientId,
        client_secret: cfg.github!.clientSecret,
        code,
        redirect_uri: `${cfg.redirectBase.replace(/\/+$/, "")}/v1/auth/oauth/github/callback`,
      }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { access_token?: unknown; error?: unknown };
    return typeof body.access_token === "string" && body.access_token ? body.access_token : null;
  } catch {
    return null;
  }
}

/**
 * Fetches the GitHub profile and picks the primary *verified* e-mail
 * (GitHub allows unverified profile e-mails). Returns null when no usable
 * e-mail is available — we key accounts on e-mail.
 */
export async function fetchGithubAccount(accessToken: string): Promise<GithubAccount | null> {
  const headers = {
    authorization: `Bearer ${accessToken}`,
    accept: "application/vnd.github+json",
    "user-agent": "staysgreen",
  };
  try {
    const userRes = await fetch(GITHUB_USER_URL, { headers });
    if (!userRes.ok) return null;
    const user = (await userRes.json()) as {
      name?: unknown;
      email?: unknown;
    };
    const name = typeof user.name === "string" && user.name ? user.name : null;

    const emailRes = await fetch(GITHUB_USER_EMAILS_URL, { headers });
    if (emailRes.ok) {
      const emails = (await emailRes.json()) as Array<{ email?: unknown; primary?: unknown; verified?: unknown }>;
      const primary = Array.isArray(emails)
        ? emails.find((e) => e.primary === true && e.verified === true && typeof e.email === "string")
        : undefined;
      if (primary && typeof primary.email === "string") {
        return { email: primary.email, name, emailVerified: true };
      }
    }
    if (typeof user.email === "string" && user.email) {
      return { email: user.email, name, emailVerified: false };
    }
    return null;
  } catch {
    return null;
  }
}
