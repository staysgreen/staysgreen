import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signSession, verifySession } from "./auth";
import { createApp } from "./app";
import {
  OAUTH_STATE_COOKIE,
  buildAuthorizeUrl,
  createState,
  exchangeCode,
  fetchGithubAccount,
  githubEnabled,
  verifyState,
  type OAuthConfig,
} from "./oauth";
import type { Database } from "@staysgreen/db";
import type { Repos } from "./repositories";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const DASHBOARD = "http://dash.test:3001";

const enabledConfig: OAuthConfig = {
  github: { clientId: "gh-client", clientSecret: "gh-secret" },
  redirectBase: "http://api.test:3000",
  dashboardUrl: DASHBOARD,
};

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

function fakeRepos(overrides: Partial<Repos> = {}): Repos {
  return {
    getUserByEmail: vi.fn().mockResolvedValue(null),
    getUserById: vi.fn().mockResolvedValue(null),
    insertUser: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({
          id: USER_ID,
          email: values.email,
          name: values.name ?? null,
          passwordHash: values.passwordHash ?? null,
          emailVerifiedAt: values.emailVerifiedAt ?? null,
          createdAt: new Date(),
        }) as never,
      ),
    markEmailVerified: vi.fn().mockResolvedValue(true),
    createEmailVerificationToken: vi.fn().mockResolvedValue(undefined),
    createWorkspace: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({ id: WS_ID, name: values.name, createdAt: new Date() }) as never,
      ),
    addMember: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) => Promise.resolve({ ...values, createdAt: new Date() }) as never),
    createSession: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({
          id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
          ...values,
          createdAt: new Date(),
          lastSeenAt: new Date(),
          revokedAt: null,
        }) as never,
      ),
    getSession: vi.fn().mockResolvedValue({
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      userId: "11111111-1111-1111-1111-111111111111",
      createdAt: new Date(),
      lastSeenAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      userAgent: null,
      ip: null,
      revokedAt: null,
    }),
    touchSession: vi.fn().mockResolvedValue(undefined),
    listWorkspacesForUser: vi.fn().mockResolvedValue([]),
    getMember: vi.fn().mockResolvedValue(null),
    getWorkspace: vi.fn().mockResolvedValue(null),
    incrementRateLimitBucket: vi
      .fn()
      .mockResolvedValue({ count: 1, windowStart: new Date(), retryAfterSeconds: 60 }),
    resetRateLimitBuckets: vi.fn().mockResolvedValue(undefined),
    decrementRateLimitBucket: vi.fn().mockResolvedValue(undefined),
    insertAuthEvent: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as Repos;
}

/** Installs a global fetch stub for the GitHub token/user/emails endpoints. */
function stubGithub(
  tokenResponse: unknown,
  userResponse: unknown = {},
  emailsResponse: unknown = [{ email: "octo@example.com", primary: true, verified: true }],
) {
  const fetchMock = vi.fn(async (url: string | URL | Request) => {
    const href = typeof url === "string" ? url : url instanceof Request ? url.url : url.href;
    if (href.includes("/login/oauth/access_token")) {
      return new Response(JSON.stringify(tokenResponse), { status: 200 });
    }
    if (href.endsWith("/user")) {
      return new Response(JSON.stringify(userResponse), { status: 200 });
    }
    if (href.endsWith("/user/emails")) {
      return new Response(JSON.stringify(emailsResponse), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("oauth state tokens", () => {
  it("verifies a freshly created state token", () => {
    const state = createState(JWT_SECRET);
    expect(verifyState(state, JWT_SECRET)).toBe(true);
  });

  it("rejects tampered, foreign-signed, malformed and expired tokens", () => {
    const state = createState(JWT_SECRET);
    const [nonce, exp] = state.split(".");
    expect(verifyState(`${nonce}.${exp}.deadbeef`, JWT_SECRET)).toBe(false);
    expect(verifyState(createState("other-secret"), JWT_SECRET)).toBe(false);
    expect(verifyState("garbage", JWT_SECRET)).toBe(false);
    expect(verifyState(undefined, JWT_SECRET)).toBe(false);
    // expired: craft an already-stale payload with a valid signature
    const past = Math.floor(Date.now() / 1000) - 1;
    const sig = createHmac("sha256", JWT_SECRET).update(`n.${past}`).digest("hex");
    expect(verifyState(`n.${past}.${sig}`, JWT_SECRET)).toBe(false);
  });
});

describe("oauth config & urls", () => {
  it("is disabled without client credentials", () => {
    expect(githubEnabled({ github: null, redirectBase: "x", dashboardUrl: "y" })).toBe(false);
    expect(githubEnabled(enabledConfig)).toBe(true);
  });

  it("builds the authorize URL with scope and callback", () => {
    const url = new URL(buildAuthorizeUrl(enabledConfig, "st.ate"));
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("gh-client");
    expect(url.searchParams.get("redirect_uri")).toBe("http://api.test:3000/v1/auth/oauth/github/callback");
    expect(url.searchParams.get("scope")).toBe("read:user user:email");
    expect(url.searchParams.get("state")).toBe("st.ate");
  });

  it("exchangeCode returns the access token, null on error or network failure", async () => {
    stubGithub({ access_token: "tok-1" });
    expect(await exchangeCode(enabledConfig, "code")).toBe("tok-1");

    stubGithub({ error: "bad_verification_code" });
    expect(await exchangeCode(enabledConfig, "code")).toBeNull();

    stubGithub({});
    expect(await exchangeCode(enabledConfig, "code")).toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    expect(await exchangeCode(enabledConfig, "code")).toBeNull();
  });

  it("fetchGithubAccount prefers the primary verified email", async () => {
    stubGithub(
      { access_token: "t" },
      { name: "Octo Cat", email: "fallback@example.com" },
      [
        { email: "other@example.com", primary: false, verified: true },
        { email: "octo@example.com", primary: true, verified: true },
      ],
    );
    expect(await fetchGithubAccount("t")).toEqual({
      email: "octo@example.com",
      name: "Octo Cat",
      emailVerified: true,
    });
  });

  it("fetchGithubAccount falls back to the profile email (untrusted), null without any", async () => {
    stubGithub({ access_token: "t" }, { name: "Octo", email: "fallback@example.com" }, []);
    expect(await fetchGithubAccount("t")).toEqual({
      email: "fallback@example.com",
      name: "Octo",
      emailVerified: false,
    });

    stubGithub({ access_token: "t" }, { name: "Octo", email: null }, []);
    expect(await fetchGithubAccount("t")).toBeNull();
  });

  it("fetchGithubAccount swallows network errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    expect(await fetchGithubAccount("t")).toBeNull();
  });
});

describe("oauth routes", () => {
  it("status reports disabled when unconfigured and enabled with the entry point", async () => {
    const off = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    let res = await off.request("/v1/auth/oauth/github/status");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: false });

    const on = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), oauth: enabledConfig });
    res = await on.request("/v1/auth/oauth/github/status");
    expect(await res.json()).toEqual({ enabled: true, authorizeUrl: "http://api.test:3000/v1/auth/oauth/github" });
  });

  it("authorize 404s when disabled", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/auth/oauth/github");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "oauth_disabled" });
  });

  it("authorize redirects to GitHub and plants the state cookie", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), oauth: enabledConfig });
    const res = await app.request("/v1/auth/oauth/github");
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location")!);
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("scope")).toBe("read:user user:email");

    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toContain(`${OAUTH_STATE_COOKIE}=`);
    expect(cookie).toContain("HttpOnly");
    // the cookie state equals the URL state and both verify
    const cookieState = cookie.split(`${OAUTH_STATE_COOKIE}=`)[1]!.split(";")[0]!;
    expect(location.searchParams.get("state")).toBe(cookieState);
    expect(verifyState(cookieState, JWT_SECRET)).toBe(true);
  });

  it("callback 404s when disabled", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/auth/oauth/github/callback?code=c&state=s");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "oauth_disabled" });
  });

  it("callback rejects a state mismatch / missing state", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), oauth: enabledConfig });
    const res = await app.request("/v1/auth/oauth/github/callback?code=c&state=tampered", {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=different` },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${DASHBOARD}/login?error=oauth_state_mismatch`);

    const noCookie = await app.request("/v1/auth/oauth/github/callback?code=c&state=whatever");
    expect(noCookie.headers.get("location")).toBe(`${DASHBOARD}/login?error=oauth_state_mismatch`);

    // cookie state must also be a valid signed token
    const state = createState("other-secret");
    const badSig = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    expect(badSig.headers.get("location")).toBe(`${DASHBOARD}/login?error=oauth_state_mismatch`);
  });

  it("callback redirects with oauth_failed when the code exchange fails", async () => {
    stubGithub({ error: "bad_verification_code" });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), oauth: enabledConfig });
    const state = createState(JWT_SECRET);
    const res = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    expect(res.headers.get("location")).toBe(`${DASHBOARD}/login?error=oauth_failed`);
  });

  it("callback redirects with oauth_email_missing when GitHub yields no email", async () => {
    stubGithub({ access_token: "t" }, { name: "Octo", email: null }, []);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), oauth: enabledConfig });
    const state = createState(JWT_SECRET);
    const res = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    expect(res.headers.get("location")).toBe(`${DASHBOARD}/login?error=oauth_email_missing`);
  });

  it("callback creates a new user + personal workspace and redirects with a valid session", async () => {
    stubGithub({ access_token: "t" }, { name: "Octo Cat", email: "octo@example.com" });
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, oauth: enabledConfig });
    const state = createState(JWT_SECRET);
    const res = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location")!);
    expect(location.origin + location.pathname).toBe(`${DASHBOARD}/api/auth/oauth/github/callback`);
    expect(location.searchParams.get("token")).toBeTruthy();

    const userId = await verifySession(location.searchParams.get("token")!, JWT_SECRET);
    expect(userId).toBe(USER_ID);

    expect(repos.insertUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "octo@example.com",
        passwordHash: null,
        name: "Octo Cat",
        // primary+verified GitHub e-mail is trusted → marked verified
        emailVerifiedAt: expect.any(Date),
      }),
    );
    expect(repos.createWorkspace).toHaveBeenCalledWith({ name: "Octo Cat's workspace" });
    expect(repos.addMember).toHaveBeenCalledWith({ workspaceId: WS_ID, userId: USER_ID, role: "owner" });
    expect(repos.createEmailVerificationToken).not.toHaveBeenCalled();
  });

  it("callback leaves new users unverified and sends a link when only the untrusted fallback e-mail exists", async () => {
    stubGithub({ access_token: "t" }, { name: "Octo", email: "fallback@example.com" }, []);
    const repos = fakeRepos();
    const mailer = { send: vi.fn().mockResolvedValue(true) };
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, mailer, oauth: enabledConfig });
    const state = createState(JWT_SECRET);
    const res = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    expect(res.status).toBe(302);
    expect(repos.insertUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "fallback@example.com",
        emailVerifiedAt: null,
      }),
    );
    expect(repos.createEmailVerificationToken).toHaveBeenCalledTimes(1);
    expect(mailer.send).toHaveBeenCalledTimes(1);
    const text = String(mailer.send.mock.calls[0]![2]);
    expect(text).toContain(`${DASHBOARD}/verify-email?token=`);
  });

  it("callback marks an existing unverified account verified when GitHub supplies a trusted e-mail", async () => {
    stubGithub({ access_token: "t" }, { name: "Octo Cat", email: "existing@example.com" });
    const repos = fakeRepos({
      getUserByEmail: vi.fn().mockResolvedValue({
        id: USER_ID,
        email: "existing@example.com",
        passwordHash: "scrypt$old",
        emailVerifiedAt: null,
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, oauth: enabledConfig });
    const state = createState(JWT_SECRET);
    const res = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    expect(res.status).toBe(302);
    expect(repos.markEmailVerified).toHaveBeenCalledWith(USER_ID);
    expect(repos.insertUser).not.toHaveBeenCalled();
  });

  it("callback logs into an existing account without touching its password", async () => {
    stubGithub({ access_token: "t" }, { name: "Octo Cat", email: "existing@example.com" });
    const repos = fakeRepos({
      getUserByEmail: vi.fn().mockResolvedValue({ id: USER_ID, email: "existing@example.com", passwordHash: "scrypt$old" }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, oauth: enabledConfig });
    const state = createState(JWT_SECRET);
    const res = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    expect(res.status).toBe(302);
    const userId = await verifySession(new URL(res.headers.get("location")!).searchParams.get("token")!, JWT_SECRET);
    expect(userId).toBe(USER_ID);
    expect(repos.insertUser).not.toHaveBeenCalled();
    expect(repos.createWorkspace).not.toHaveBeenCalled();
    expect(repos.addMember).not.toHaveBeenCalled();
  });

  it("callback clears the state cookie on success", async () => {
    stubGithub({ access_token: "t" }, { name: "Octo Cat", email: "octo@example.com" });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), oauth: enabledConfig });
    const state = createState(JWT_SECRET);
    const res = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    const cleared = res.headers.getSetCookie().find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`));
    expect(cleared).toContain("Max-Age=0");
  });

  it("the issued session token round-trips through /v1/auth/me", async () => {
    stubGithub({ access_token: "t" }, { name: "Octo Cat", email: "octo@example.com" });
    const repos = fakeRepos({
      getUserById: vi.fn().mockResolvedValue({ id: USER_ID, email: "octo@example.com", name: "Octo Cat", createdAt: new Date() }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, oauth: enabledConfig });
    const state = createState(JWT_SECRET);
    const res = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    const token = new URL(res.headers.get("location")!).searchParams.get("token")!;
    const me = await app.request("/v1/auth/me", { headers: { authorization: `Bearer ${token}` } });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { email: string }).email).toBe("octo@example.com");
  });
});
