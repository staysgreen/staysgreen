import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@staysgreen/db";
import { createApp } from "./app";
import { hashAccountToken } from "./account-security";
import { hashPassword, signSession, verifyPassword, verifySession } from "./auth";
import { createState, OAUTH_STATE_COOKIE, type OAuthConfig } from "./oauth";
import type { Repos } from "./repositories";
import {
  generateTotp,
  generateTotpSecret,
  hashRecoveryCode,
  hashTwoFactorChallengeToken,
  verifyTotp,
} from "./two-factor";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const SESSION_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const DASHBOARD = "http://dash.test:3001";

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

interface FakeUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string | null;
  emailVerifiedAt: Date | null;
  twoFactorSecret: string | null;
  twoFactorEnabledAt: Date | null;
  twoFactorPendingSecret: string | null;
  twoFactorPendingExpiresAt: Date | null;
  createdAt: Date;
}

interface FakeChallenge {
  id: string;
  userId: string;
  tokenHash: string;
  source: string;
  expiresAt: Date;
  usedAt: Date | null;
  failedAttempts: number;
  userAgent: string | null;
  ip: string | null;
  createdAt: Date;
}

interface AuditRow {
  workspaceId: string;
  userId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
}

interface HarnessOptions {
  passwordHash?: string | null;
  twoFactor?: { secret: string; recoveryCodes?: string[] };
}

async function makeHarness(options: HarnessOptions = {}) {
  const user: FakeUser = {
    id: USER_ID,
    email: "ada@example.com",
    name: "Ada",
    passwordHash: options.passwordHash === undefined ? await hashPassword("old-password") : options.passwordHash,
    emailVerifiedAt: new Date("2026-01-01T00:00:00Z"),
    twoFactorSecret: options.twoFactor?.secret ?? null,
    twoFactorEnabledAt: options.twoFactor ? new Date("2026-01-01T00:00:00Z") : null,
    twoFactorPendingSecret: null,
    twoFactorPendingExpiresAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
  const state = {
    user,
    sessions: [] as Array<Record<string, unknown>>,
    challenges: [] as FakeChallenge[],
    passwordResetTokens: new Map<
      string,
      { id: string; userId: string; tokenHash: string; expiresAt: Date; usedAt: Date | null }
    >(),
    recoveryCodes: new Map<string, { usedAt: Date | null }>(),
    auditLogs: [] as AuditRow[],
    nextId: 1,
  };
  for (const code of options.twoFactor?.recoveryCodes ?? []) {
    state.recoveryCodes.set(hashRecoveryCode(code), { usedAt: null });
  }
  const workspace = {
    id: WS_ID,
    name: "Test workspace",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    digestEnabled: false,
    digestDay: 1,
    retentionDays: null,
  };
  const repos = {
    getUserByEmail: vi.fn(async (email: string) => (state.user.email === email ? state.user : null)),
    getUserById: vi.fn(async (id: string) => (state.user.id === id ? state.user : null)),
    insertUser: vi.fn(),
    updateUser: vi.fn(),
    updateUserPassword: vi.fn(async (_id: string, passwordHash: string) => {
      state.user.passwordHash = passwordHash;
      return true;
    }),
    markEmailVerified: vi.fn(async () => {
      state.user.emailVerifiedAt = new Date();
      return true;
    }),
    getPasswordResetTokenByHash: vi.fn(async (tokenHash: string) => {
      return [...state.passwordResetTokens.values()].find((row) => row.tokenHash === tokenHash) ?? null;
    }),
    consumePasswordResetToken: vi.fn(async (id: string) => {
      const row = state.passwordResetTokens.get(id);
      if (!row || row.usedAt) return false;
      row.usedAt = new Date();
      return true;
    }),
    deletePasswordResetTokensForUser: vi.fn(async (userId: string) => {
      for (const [id, row] of state.passwordResetTokens) {
        if (row.userId === userId) state.passwordResetTokens.delete(id);
      }
    }),
    revokeAllSessions: vi.fn(async () => 0),
    setTwoFactorPending: vi.fn(async (_id: string, secret: string, expiresAt: Date) => {
      state.user.twoFactorPendingSecret = secret;
      state.user.twoFactorPendingExpiresAt = expiresAt;
      return true;
    }),
    activateTwoFactor: vi.fn(async (_id: string, secret: string) => {
      state.user.twoFactorSecret = secret;
      state.user.twoFactorEnabledAt = new Date();
      state.user.twoFactorPendingSecret = null;
      state.user.twoFactorPendingExpiresAt = null;
      return true;
    }),
    clearTwoFactor: vi.fn(async () => {
      state.user.twoFactorSecret = null;
      state.user.twoFactorEnabledAt = null;
      state.user.twoFactorPendingSecret = null;
      state.user.twoFactorPendingExpiresAt = null;
      return true;
    }),
    replaceRecoveryCodes: vi.fn(async (_userId: string, hashes: string[]) => {
      state.recoveryCodes.clear();
      for (const hash of hashes) state.recoveryCodes.set(hash, { usedAt: null });
    }),
    consumeRecoveryCode: vi.fn(async (_userId: string, codeHash: string) => {
      const entry = state.recoveryCodes.get(codeHash);
      if (!entry || entry.usedAt) return false;
      entry.usedAt = new Date();
      return true;
    }),
    countUnusedRecoveryCodes: vi.fn(async () => {
      let count = 0;
      for (const entry of state.recoveryCodes.values()) if (!entry.usedAt) count++;
      return count;
    }),
    deleteRecoveryCodes: vi.fn(async () => {
      state.recoveryCodes.clear();
    }),
    createTwoFactorChallenge: vi.fn(
      async (values: {
        userId: string;
        tokenHash: string;
        source: string;
        expiresAt: Date;
        userAgent: string | null;
        ip: string | null;
      }) => {
        const row: FakeChallenge = {
          id: `challenge-${state.nextId++}`,
          ...values,
          usedAt: null,
          failedAttempts: 0,
          createdAt: new Date(),
        };
        state.challenges.push(row);
        return row;
      },
    ),
    getTwoFactorChallengeByTokenHash: vi.fn(
      async (tokenHash: string) => state.challenges.find((c) => c.tokenHash === tokenHash) ?? null,
    ),
    incrementTwoFactorChallengeFailures: vi.fn(async (id: string) => {
      const row = state.challenges.find((c) => c.id === id);
      if (!row) return 0;
      row.failedAttempts += 1;
      return row.failedAttempts;
    }),
    useTwoFactorChallenge: vi.fn(async (id: string) => {
      const row = state.challenges.find((c) => c.id === id);
      if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now()) return false;
      row.usedAt = new Date();
      return true;
    }),
    deleteTwoFactorChallenges: vi.fn(async (userId: string) => {
      state.challenges = state.challenges.filter((c) => c.userId !== userId);
    }),
    pruneExpiredTwoFactorChallenges: vi.fn(async (_userId: string, now: Date) => {
      state.challenges = state.challenges.filter((c) => c.expiresAt.getTime() >= now.getTime());
    }),
    createSession: vi.fn(async (values: Record<string, unknown>) => {
      const row = {
        id: SESSION_ID,
        ...values,
        createdAt: new Date(),
        lastSeenAt: new Date(),
        revokedAt: null,
      };
      state.sessions.push(row);
      return row;
    }),
    getSession: vi.fn(async (id: string) => state.sessions.find((s) => s.id === id) ?? null),
    listActiveSessions: vi.fn(async () => state.sessions),
    revokeSession: vi.fn(async () => true),
    revokeOtherSessions: vi.fn(async () => 0),
    touchSession: vi.fn(async () => undefined),
    listWorkspacesForUser: vi.fn(async () => [{ workspace, role: "owner" }]),
    getMember: vi.fn(async () => ({ workspaceId: WS_ID, userId: USER_ID, role: "owner", createdAt: new Date() })),
    getWorkspace: vi.fn(async () => workspace),
    createWorkspace: vi.fn(),
    addMember: vi.fn(),
    insertAuditLog: vi.fn(async (values: AuditRow) => {
      state.auditLogs.push(values);
    }),
    listAuditLogs: vi.fn(async () => ({ logs: [], hasMore: false })),
    incrementRateLimitBucket: vi.fn(async () => ({
      count: 1,
      windowStart: new Date("2026-01-01T00:00:00Z"),
      retryAfterSeconds: 60,
    })),
    decrementRateLimitBucket: vi.fn(async () => undefined),
    resetRateLimitBuckets: vi.fn(async () => undefined),
    insertAuthEvent: vi.fn(async () => undefined),
  };
  const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repos as unknown as Repos });
  const token = await signSession(USER_ID, JWT_SECRET);
  return { app, state, repos, token, workspace };
}

function jsonRequest(token: string, body: unknown): RequestInit {
  return {
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function enroll(h: Awaited<ReturnType<typeof makeHarness>>) {
  const setupRes = await h.app.request("/v1/auth/2fa/setup", {
    method: "POST",
    headers: { authorization: `Bearer ${h.token}` },
  });
  expect(setupRes.status).toBe(200);
  const setup = (await setupRes.json()) as { secret: string; otpauthUri: string };
  const enableRes = await h.app.request("/v1/auth/2fa/enable", {
    method: "POST",
    ...jsonRequest(h.token, { code: generateTotp(setup.secret, { timeMs: Date.now() }) }),
  });
  expect(enableRes.status).toBe(200);
  const enabled = (await enableRes.json()) as { recoveryCodes: string[] };
  return { secret: setup.secret, otpauthUri: setup.otpauthUri, recoveryCodes: enabled.recoveryCodes };
}

async function login(app: Awaited<ReturnType<typeof makeHarness>>["app"], password = "old-password") {
  const res = await app.request("/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "ada@example.com", password }),
  });
  return { res, body: (await res.json()) as Record<string, unknown> };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("two-factor status & enrollment", () => {
  it("reports disabled status by default", async () => {
    const h = await makeHarness();
    const res = await h.app.request("/v1/auth/2fa/status", {
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      enabled: false,
      enabledAt: null,
      recoveryCodesRemaining: 0,
      hasPassword: true,
    });
  });

  it("starts enrollment with a base32 secret and otpauth URI stored as pending", async () => {
    const h = await makeHarness();
    const res = await h.app.request("/v1/auth/2fa/setup", {
      method: "POST",
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      secret: string;
      otpauthUri: string;
      issuer: string;
      account: string;
      expiresAt: string;
    };
    expect(body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(body.otpauthUri).toContain(`secret=${body.secret}`);
    expect(body.otpauthUri).toContain("issuer=StaysGreen");
    expect(body.account).toBe("ada@example.com");
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(h.state.user.twoFactorPendingSecret).toBe(body.secret);
    expect(h.state.user.twoFactorSecret).toBeNull();
  });

  it("refuses to start a new setup while already enabled", async () => {
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret } });
    const res = await h.app.request("/v1/auth/2fa/setup", {
      method: "POST",
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already_enabled" });
  });

  it("requires a valid pending enrollment code to enable and returns recovery codes once", async () => {
    const h = await makeHarness();

    const noSetup = await h.app.request("/v1/auth/2fa/enable", {
      method: "POST",
      ...jsonRequest(h.token, { code: "123456" }),
    });
    expect(noSetup.status).toBe(400);
    expect(await noSetup.json()).toMatchObject({ error: "setup_required" });

    const setupRes = await h.app.request("/v1/auth/2fa/setup", {
      method: "POST",
      headers: { authorization: `Bearer ${h.token}` },
    });
    const setup = (await setupRes.json()) as { secret: string };

    h.state.user.twoFactorPendingExpiresAt = new Date(Date.now() - 1000);
    const expiredRes = await h.app.request("/v1/auth/2fa/enable", {
      method: "POST",
      ...jsonRequest(h.token, { code: generateTotp(setup.secret, { timeMs: Date.now() }) }),
    });
    expect(expiredRes.status).toBe(400);
    expect(await expiredRes.json()).toMatchObject({ error: "setup_expired" });

    h.state.user.twoFactorPendingExpiresAt = new Date(Date.now() + 60_000);
    const code = generateTotp(setup.secret, { timeMs: Date.now() });
    const wrong = code === "000000" ? "111111" : "000000";
    const badRes = await h.app.request("/v1/auth/2fa/enable", {
      method: "POST",
      ...jsonRequest(h.token, { code: wrong }),
    });
    expect(badRes.status).toBe(400);
    expect(await badRes.json()).toMatchObject({ error: "invalid_code" });

    const badFormat = await h.app.request("/v1/auth/2fa/enable", {
      method: "POST",
      ...jsonRequest(h.token, { code: "12ab" }),
    });
    expect(badFormat.status).toBe(400);

    const okRes = await h.app.request("/v1/auth/2fa/enable", {
      method: "POST",
      ...jsonRequest(h.token, { code }),
    });
    expect(okRes.status).toBe(200);
    const ok = (await okRes.json()) as { ok: boolean; recoveryCodes: string[] };
    expect(ok.ok).toBe(true);
    expect(ok.recoveryCodes).toHaveLength(10);
    expect(new Set(ok.recoveryCodes).size).toBe(10);

    expect(h.state.user.twoFactorSecret).toBe(setup.secret);
    expect(h.state.user.twoFactorEnabledAt).toBeInstanceOf(Date);
    expect(h.state.user.twoFactorPendingSecret).toBeNull();
    // Only hashes are persisted.
    expect(h.state.recoveryCodes.size).toBe(10);
    for (const storedHash of h.state.recoveryCodes.keys()) {
      expect(storedHash).toMatch(/^[0-9a-f]{64}$/);
      expect(ok.recoveryCodes).not.toContain(storedHash);
      for (const plain of ok.recoveryCodes) {
        expect(storedHash).not.toContain(plain.replace("-", ""));
      }
    }

    const audit = h.state.auditLogs.find((entry) => entry.action === "two_factor.enabled");
    expect(audit).toBeTruthy();
    const auditJson = JSON.stringify(h.state.auditLogs);
    expect(auditJson).not.toContain(setup.secret);
    expect(auditJson).not.toContain(ok.recoveryCodes[0]!);

    const statusRes = await h.app.request("/v1/auth/2fa/status", {
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(await statusRes.json()).toMatchObject({
      enabled: true,
      recoveryCodesRemaining: 10,
      hasPassword: true,
    });

    const meRes = await h.app.request("/v1/auth/me", {
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(await meRes.json()).toMatchObject({ twoFactorEnabled: true });
  });
});

describe("login challenge", () => {
  it("keeps non-2FA login behavior unchanged", async () => {
    const h = await makeHarness();
    const { res, body } = await login(h.app);
    expect(res.status).toBe(200);
    expect(typeof body.token).toBe("string");
    expect(body.requiresTwoFactor).toBeUndefined();
    expect(h.repos.createSession).toHaveBeenCalledTimes(1);
  });

  it("returns a short-lived hashed challenge instead of a session when 2FA is enabled", async () => {
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret } });
    const { res, body } = await login(h.app);
    expect(res.status).toBe(200);
    expect(body.requiresTwoFactor).toBe(true);
    expect(typeof body.challengeToken).toBe("string");
    expect(body.token).toBeUndefined();
    expect(body.expiresInSeconds).toBe(300);
    expect(h.repos.createSession).not.toHaveBeenCalled();
    expect(h.state.challenges).toHaveLength(1);
    const challenge = h.state.challenges[0]!;
    expect(challenge.source).toBe("password");
    expect(challenge.tokenHash).toBe(hashTwoFactorChallengeToken(body.challengeToken as string));
    expect(challenge.tokenHash).not.toBe(body.challengeToken);
    expect(challenge.expiresAt.getTime()).toBeGreaterThan(Date.now() + 290_000);
  });

  it("completes login with a valid TOTP code and rejects replay of the used challenge", async () => {
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret } });
    const { body: challenge } = await login(h.app);
    const challengeToken = challenge.challengeToken as string;
    const code = generateTotp(secret, { timeMs: Date.now() });

    const verifyRes = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeToken, code }),
    });
    expect(verifyRes.status).toBe(200);
    const verified = (await verifyRes.json()) as { token: string };
    expect(await verifySession(verified.token, JWT_SECRET)).toBe(USER_ID);
    expect(h.repos.createSession).toHaveBeenCalledTimes(1);
    expect(h.state.challenges[0]!.usedAt).toBeInstanceOf(Date);

    const replay = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeToken, code }),
    });
    expect(replay.status).toBe(401);
    expect(await replay.json()).toEqual({ error: "challenge_used" });
    expect(h.repos.createSession).toHaveBeenCalledTimes(1);
  });

  it("rejects expired challenges", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret } });
    const { body: challenge } = await login(h.app);
    vi.advanceTimersByTime(300_001);
    const res = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeToken: challenge.challengeToken,
        code: generateTotp(secret, { timeMs: Date.now() }),
      }),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "challenge_expired" });
    expect(h.repos.createSession).not.toHaveBeenCalled();
  });

  it("rejects unknown challenge tokens and invalid bodies", async () => {
    const h = await makeHarness();
    const unknown = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeToken: "x".repeat(32), code: "123456" }),
    });
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual({ error: "challenge_invalid" });

    const bad = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeToken: "short", code: "1" }),
    });
    expect(bad.status).toBe(400);
  });

  it("rate-limits failed attempts per challenge and audits failures without codes", async () => {
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret } });
    const { body: challenge } = await login(h.app);
    const valid = generateTotp(secret, { timeMs: Date.now() });
    const wrong = valid === "000000" ? "111111" : "000000";

    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = await h.app.request("/v1/auth/2fa/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ challengeToken: challenge.challengeToken, code: wrong }),
      });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_code", attemptsRemaining: 5 - attempt });
    }
    const fifth = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeToken: challenge.challengeToken, code: wrong }),
    });
    expect(fifth.status).toBe(429);
    expect(await fifth.json()).toEqual({ error: "challenge_locked", attemptsRemaining: 0 });

    // Even a correct code cannot unlock a locked challenge.
    const locked = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeToken: challenge.challengeToken, code: valid }),
    });
    expect(locked.status).toBe(429);
    expect(h.repos.createSession).not.toHaveBeenCalled();

    const failures = h.state.auditLogs.filter((l) => l.action === "two_factor.challenge_failed");
    expect(failures).toHaveLength(5);
    const auditJson = JSON.stringify(h.state.auditLogs);
    expect(auditJson).not.toContain(wrong);
    expect(auditJson).not.toContain(valid);
    expect(auditJson).not.toContain(secret);
    expect(failures[0]!.metadata).toEqual({ method: "totp" });
  });

  it("accepts a recovery code once, normalized, and audits recovery use", async () => {
    const secret = generateTotpSecret();
    const recoveryCode = "ABCDE-FGHJK";
    const h = await makeHarness({ twoFactor: { secret, recoveryCodes: [recoveryCode, "KLMNP-QRSTU"] } });

    const firstChallenge = (await login(h.app)).body;
    const verify = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeToken: firstChallenge.challengeToken,
        code: "abcde fghjk",
      }),
    });
    expect(verify.status).toBe(200);
    expect(h.state.recoveryCodes.get(hashRecoveryCode(recoveryCode))?.usedAt).toBeInstanceOf(Date);
    expect(h.state.auditLogs.some((l) => l.action === "two_factor.recovery_code_used")).toBe(true);

    // Same recovery code cannot be used again on a new challenge.
    const secondChallenge = (await login(h.app)).body;
    const replay = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeToken: secondChallenge.challengeToken,
        code: recoveryCode,
      }),
    });
    expect(replay.status).toBe(401);
    expect(await replay.json()).toMatchObject({ error: "invalid_code" });

    // Wrong-format recovery code also counts as a failure and never logs the code.
    const auditJson = JSON.stringify(h.state.auditLogs);
    expect(auditJson).not.toContain(recoveryCode);
    expect(auditJson).not.toContain("ABCDEFGHJK");
  });

  it("rejects a challenge if 2FA was disabled before verification", async () => {
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret } });
    const { body: challenge } = await login(h.app);
    h.state.user.twoFactorEnabledAt = null;
    const res = await h.app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeToken: challenge.challengeToken,
        code: generateTotp(secret, { timeMs: Date.now() }),
      }),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "challenge_invalid" });
  });
});

describe("recovery code regeneration & disable", () => {
  it("regenerates codes after password proof and invalidates the old set", async () => {
    const h = await makeHarness();
    const { recoveryCodes: oldCodes } = await enroll(h);

    const wrong = await h.app.request("/v1/auth/2fa/recovery-codes/regenerate", {
      method: "POST",
      ...jsonRequest(h.token, { currentPassword: "not-it" }),
    });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "invalid_current_password" });
    expect(h.repos.replaceRecoveryCodes).toHaveBeenCalledTimes(1); // only enrollment

    const res = await h.app.request("/v1/auth/2fa/recovery-codes/regenerate", {
      method: "POST",
      ...jsonRequest(h.token, { currentPassword: "old-password" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { recoveryCodes: string[] };
    expect(body.recoveryCodes).toHaveLength(10);
    expect(h.state.recoveryCodes.size).toBe(10);
    expect(h.state.recoveryCodes.has(hashRecoveryCode(oldCodes[0]!))).toBe(false);
    expect(h.state.auditLogs.some((l) => l.action === "two_factor.recovery_codes_regenerated")).toBe(true);
    expect(JSON.stringify(h.state.auditLogs)).not.toContain(body.recoveryCodes[0]!);
  });

  it("accepts TOTP or a single-use recovery code as proof to regenerate", async () => {
    const secret = generateTotpSecret();
    const recovery = "ABCDE-FGHJK";
    const h = await makeHarness({ twoFactor: { secret, recoveryCodes: [recovery] } });

    const missing = await h.app.request("/v1/auth/2fa/recovery-codes/regenerate", {
      method: "POST",
      ...jsonRequest(h.token, {}),
    });
    expect(missing.status).toBe(400);

    const totpRes = await h.app.request("/v1/auth/2fa/recovery-codes/regenerate", {
      method: "POST",
      ...jsonRequest(h.token, { code: generateTotp(secret, { timeMs: Date.now() }) }),
    });
    expect(totpRes.status).toBe(200);

    // Re-seed a single recovery code and use it as proof.
    const h2 = await makeHarness({ twoFactor: { secret, recoveryCodes: [recovery] } });
    const recoveryRes = await h2.app.request("/v1/auth/2fa/recovery-codes/regenerate", {
      method: "POST",
      ...jsonRequest(h2.token, { code: recovery }),
    });
    expect(recoveryRes.status).toBe(200);
    expect(h2.state.recoveryCodes.size).toBe(10);
    expect(h2.state.auditLogs.some((l) => l.action === "two_factor.recovery_code_used")).toBe(true);
  });

  it("rejects regeneration when 2FA is not enabled or proof is invalid", async () => {
    const disabled = await makeHarness();
    const res = await disabled.app.request("/v1/auth/2fa/recovery-codes/regenerate", {
      method: "POST",
      ...jsonRequest(disabled.token, { currentPassword: "old-password" }),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "not_enabled" });

    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret, recoveryCodes: ["ABCDE-FGHJK"] } });
    const bad = await h.app.request("/v1/auth/2fa/recovery-codes/regenerate", {
      method: "POST",
      ...jsonRequest(h.token, { code: "000000" }),
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "invalid_code" });
    expect(h.state.recoveryCodes.size).toBe(1);
  });

  it("disables 2FA after password proof and clears secrets/codes/challenges", async () => {
    const h = await makeHarness();
    await enroll(h);
    await login(h.app); // leaves a pending challenge to be cleared
    expect(h.state.challenges.length).toBeGreaterThan(0);

    const res = await h.app.request("/v1/auth/2fa/disable", {
      method: "POST",
      ...jsonRequest(h.token, { currentPassword: "old-password" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(h.state.user.twoFactorSecret).toBeNull();
    expect(h.state.user.twoFactorEnabledAt).toBeNull();
    expect(h.state.recoveryCodes.size).toBe(0);
    expect(h.state.challenges).toHaveLength(0);
    expect(h.state.auditLogs.some((l) => l.action === "two_factor.disabled")).toBe(true);
    expect(JSON.stringify(h.state.auditLogs)).not.toContain("old-password");

    // Login is back to the normal direct-session flow.
    const after = await login(h.app);
    expect(after.body.token).toBeTruthy();
    expect(after.body.requiresTwoFactor).toBeUndefined();
  });

  it("disables 2FA with a TOTP code or recovery code and rejects invalid proof", async () => {
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret, recoveryCodes: ["ABCDE-FGHJK"] } });
    const bad = await h.app.request("/v1/auth/2fa/disable", {
      method: "POST",
      ...jsonRequest(h.token, { code: "000000" }),
    });
    expect(bad.status).toBe(400);
    expect(h.state.user.twoFactorSecret).toBe(secret);

    const totp = await h.app.request("/v1/auth/2fa/disable", {
      method: "POST",
      ...jsonRequest(h.token, { code: generateTotp(secret, { timeMs: Date.now() }) }),
    });
    expect(totp.status).toBe(200);

    const h2 = await makeHarness({ twoFactor: { secret, recoveryCodes: ["ABCDE-FGHJK"] } });
    const recovery = await h2.app.request("/v1/auth/2fa/disable", {
      method: "POST",
      ...jsonRequest(h2.token, { code: "ABCDE-FGHJK" }),
    });
    expect(recovery.status).toBe(200);
    expect(h2.state.auditLogs.some((l) => l.action === "two_factor.recovery_code_used")).toBe(true);

    const h3 = await makeHarness();
    const disabled = await h3.app.request("/v1/auth/2fa/disable", {
      method: "POST",
      ...jsonRequest(h3.token, { currentPassword: "old-password" }),
    });
    expect(disabled.status).toBe(409);
    expect(await disabled.json()).toEqual({ error: "not_enabled" });
  });

  it("does not let password reset bypass or disable 2FA", async () => {
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret } });
    const token = "reset-token-".repeat(6);
    const tokenHash = hashAccountToken(token);
    h.state.passwordResetTokens.set("reset-row-1", {
      id: "reset-row-1",
      userId: USER_ID,
      tokenHash,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
    });
    // A pending login challenge exists before the reset.
    await login(h.app);
    expect(h.state.challenges.length).toBeGreaterThan(0);

    const res = await h.app.request("/v1/auth/reset-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, password: "new-password-123" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await verifyPassword("new-password-123", h.state.user.passwordHash!)).toBe(true);
    // 2FA stays enabled and the pending challenge is invalidated.
    expect(h.state.user.twoFactorSecret).toBe(secret);
    expect(h.state.user.twoFactorEnabledAt).toBeInstanceOf(Date);
    expect(h.state.challenges).toHaveLength(0);
    expect(h.repos.revokeAllSessions).toHaveBeenCalledWith(USER_ID);

    // Logging in with the new password still requires the second factor.
    const after = await login(h.app, "new-password-123");
    expect(after.res.status).toBe(200);
    expect(after.body.requiresTwoFactor).toBe(true);
    expect(after.body.token).toBeUndefined();
  });

  it("password change does not bypass or disable 2FA", async () => {
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret } });
    const res = await h.app.request("/v1/auth/password", {
      method: "POST",
      ...jsonRequest(h.token, { currentPassword: "old-password", newPassword: "new-password-123" }),
    });
    expect(res.status).toBe(200);
    expect(h.state.user.twoFactorSecret).toBe(secret);
    expect(h.state.user.twoFactorEnabledAt).toBeInstanceOf(Date);
    // New password still leads to a 2FA challenge, never a direct session.
    const { body } = await login(h.app, "new-password-123");
    expect(body.requiresTwoFactor).toBe(true);
    expect(body.token).toBeUndefined();
  });
});

describe("OAuth login with two-factor enabled", () => {
  const enabledConfig: OAuthConfig = {
    github: { clientId: "gh-client", clientSecret: "gh-secret" },
    redirectBase: "http://api.test:3000",
    dashboardUrl: DASHBOARD,
  };

  function stubGithub() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const href = typeof url === "string" ? url : url instanceof Request ? url.url : url.href;
        if (href.includes("/login/oauth/access_token")) {
          return new Response(JSON.stringify({ access_token: "gh-token" }), { status: 200 });
        }
        if (href.endsWith("/user")) {
          return new Response(JSON.stringify({ name: "Ada", email: "ada@example.com" }), { status: 200 });
        }
        if (href.endsWith("/user/emails")) {
          return new Response(JSON.stringify([{ email: "ada@example.com", primary: true, verified: true }]), {
            status: 200,
          });
        }
        return new Response("{}", { status: 404 });
      }),
    );
  }

  it("redirects OAuth callbacks for 2FA accounts to a pending challenge instead of a session", async () => {
    stubGithub();
    const secret = generateTotpSecret();
    const h = await makeHarness({ twoFactor: { secret } });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: h.repos as unknown as Repos,
      oauth: enabledConfig,
    });
    const state = createState(JWT_SECRET);
    const res = await app.request(`/v1/auth/oauth/github/callback?code=c&state=${state}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` },
    });
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location")!);
    expect(location.origin + location.pathname).toBe(`${DASHBOARD}/api/auth/oauth/github/callback`);
    expect(location.searchParams.get("token")).toBeNull();
    const challengeToken = location.searchParams.get("challenge");
    expect(challengeToken).toBeTruthy();
    expect(h.repos.createSession).not.toHaveBeenCalled();
    expect(h.state.challenges).toHaveLength(1);
    expect(h.state.challenges[0]!.source).toBe("oauth");

    const verify = await app.request("/v1/auth/2fa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeToken,
        code: generateTotp(secret, { timeMs: Date.now() }),
      }),
    });
    expect(verify.status).toBe(200);
    const body = (await verify.json()) as { token: string };
    expect(await verifySession(body.token, JWT_SECRET)).toBe(USER_ID);
    expect(verifyTotp(secret, generateTotp(secret, { timeMs: Date.now() }), { timeMs: Date.now() })).toBe(true);
  });
});
