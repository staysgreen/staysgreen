/**
 * E-mail deliverability routes: feature status, test-send (sanitized errors,
 * audit, SMTP-disabled state) and workspace suppression list CRUD with role
 * checks + workspace scoping. Fake repositories, no SMTP/PostgreSQL.
 */
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@staysgreen/db";
import { createApp } from "./app";
import { signSession } from "./auth";
import type { Repos } from "./repositories";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const SUPP_ID = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

function suppression(overrides: Record<string, unknown> = {}) {
  return {
    id: SUPP_ID,
    workspaceId: WS_ID,
    email: "bounced@example.com",
    reason: "manual",
    createdBy: USER_ID,
    createdByEmail: "me@example.com",
    createdAt: new Date("2026-12-01T10:00:00Z"),
    ...overrides,
  };
}

function fixture(role = "owner", overrides: Partial<Repos> = {}) {
  return {
    getUserById: vi
      .fn()
      .mockResolvedValue({ id: USER_ID, email: "me@example.com", name: "Me", passwordHash: null, createdAt: new Date() }),
    getWorkspace: vi.fn().mockResolvedValue({ id: WS_ID, name: "Test workspace", createdAt: new Date() }),
    getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role, createdAt: new Date() }),
    listWorkspacesForUser: vi.fn().mockResolvedValue([]),
    listEmailSuppressions: vi.fn().mockResolvedValue({ items: [suppression()], total: 1 }),
    getEmailSuppression: vi.fn().mockResolvedValue(suppression()),
    addEmailSuppression: vi.fn().mockImplementation((values: Record<string, unknown>) =>
      Promise.resolve({
        suppression: {
          id: SUPP_ID,
          workspaceId: values.workspaceId,
          email: values.email,
          reason: values.reason ?? "manual",
          createdBy: values.createdBy ?? null,
          createdAt: new Date("2026-12-01T10:00:00Z"),
        },
        created: true,
      }),
    ),
    deleteEmailSuppression: vi.fn().mockResolvedValue(true),
    insertAuditLog: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as Repos;
}

async function auth(role = "owner") {
  return {
    authorization: `Bearer ${await signSession(USER_ID, JWT_SECRET)}`,
    "x-workspace-id": WS_ID,
    "content-type": "application/json",
  };
}

function makeApp(repos: Repos, extra: Partial<Parameters<typeof createApp>[0]> = {}) {
  return createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, ...extra });
}

describe("GET /v1/email/status", () => {
  it("reports configured state and the current user's recipient", async () => {
    const off = await makeApp(fixture()).request("/v1/email/status", { headers: await auth() });
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ configured: false, recipient: "me@example.com" });

    const on = await makeApp(fixture(), { mailer: { send: vi.fn() } as never }).request(
      "/v1/email/status",
      { headers: await auth() },
    );
    expect(await on.json()).toEqual({ configured: true, recipient: "me@example.com" });
  });

  it("requires authentication", async () => {
    const res = await makeApp(fixture()).request("/v1/email/status");
    expect(res.status).toBe(401);
  });
});

describe("POST /v1/email/test", () => {
  it("sends a branded test message to the current user and audits success", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const repos = fixture();
    const res = await makeApp(repos, { mailer: { send } as never }).request("/v1/email/test", {
      method: "POST",
      headers: await auth("viewer"),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    const [to, subject, text, html] = send.mock.calls[0] as unknown as [string, string, string, string];
    expect(to).toBe("me@example.com");
    expect(subject).toBe("StaysGreen test e-mail");
    expect(text).toContain("Test workspace");
    expect(text).toContain("me@example.com");
    expect(html).toContain("StaysGreen");
    expect(html).toContain("me@example.com");
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "email.test_sent", metadata: { email: "me@example.com" } }),
    );
  });

  it("returns 503 with a clear error when SMTP is unset", async () => {
    const res = await makeApp(fixture()).request("/v1/email/test", {
      method: "POST",
      headers: await auth(),
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "smtp_not_configured" });
  });

  it("classifies SMTP failures without leaking credentials or raw server text", async () => {
    const mailer = {
      send: vi.fn(),
      sendDetailed: vi.fn().mockResolvedValue({
        ok: false,
        error: "auth_failed",
        raw: "535 5.7.8 Authentication failed for user secret-user pass=hunter2",
      }),
    };
    const repos = fixture();
    const res = await makeApp(repos, { mailer: mailer as never }).request("/v1/email/test", {
      method: "POST",
      headers: await auth(),
    });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ ok: false, error: "auth_failed" });
    expect(JSON.stringify(body)).not.toContain("hunter2");
    expect(JSON.stringify(body)).not.toContain("secret-user");
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "email.test_failed",
        metadata: { email: "me@example.com", error: "auth_failed" },
      }),
    );
  });

  it("maps a plain false send to delivery_failed", async () => {
    const res = await makeApp(fixture(), { mailer: { send: vi.fn().mockResolvedValue(false) } as never }).request(
      "/v1/email/test",
      { method: "POST", headers: await auth() },
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: "delivery_failed" });
  });
});

describe("GET /v1/email-suppressions", () => {
  it("lists suppressions with search/pagination for any workspace member", async () => {
    const repos = fixture("viewer");
    const res = await makeApp(repos).request("/v1/email-suppressions?q=bounced&limit=10&offset=20", {
      headers: await auth("viewer"),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ email: string; createdByEmail: string }>;
      total: number;
      q: string;
      limit: number;
      offset: number;
    };
    expect(body.items[0]!.email).toBe("bounced@example.com");
    expect(body.total).toBe(1);
    expect(body).toMatchObject({ q: "bounced", limit: 10, offset: 20 });
    expect(repos.listEmailSuppressions).toHaveBeenCalledWith(WS_ID, {
      q: "bounced",
      limit: 10,
      offset: 20,
    });
  });

  it("validates query parameters", async () => {
    const res = await makeApp(fixture()).request("/v1/email-suppressions?limit=0", {
      headers: await auth(),
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /v1/email-suppressions", () => {
  it("adds a normalized suppression and audits creation", async () => {
    const repos = fixture();
    const res = await makeApp(repos).request("/v1/email-suppressions", {
      method: "POST",
      headers: await auth(),
      body: JSON.stringify({ email: "  Bounced@Example.COM ", reason: "complaint" }),
    });
    expect(res.status).toBe(201);
    expect(repos.addEmailSuppression).toHaveBeenCalledWith({
      workspaceId: WS_ID,
      email: "bounced@example.com",
      reason: "complaint",
      createdBy: USER_ID,
    });
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "email_suppression.created" }),
    );
  });

  it("is idempotent for an existing address and returns 200 without duplicate audit", async () => {
    const repos = fixture("owner", {
      addEmailSuppression: vi.fn().mockResolvedValue({
        suppression: {
          id: SUPP_ID,
          workspaceId: WS_ID,
          email: "bounced@example.com",
          reason: "manual",
          createdBy: null,
          createdAt: new Date(),
        },
        created: false,
      }),
    });
    const res = await makeApp(repos).request("/v1/email-suppressions", {
      method: "POST",
      headers: await auth(),
      body: JSON.stringify({ email: "bounced@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(repos.insertAuditLog).not.toHaveBeenCalled();
  });

  it("forbids non-admins and rejects invalid addresses", async () => {
    for (const role of ["member", "viewer"]) {
      const res = await makeApp(fixture(role)).request("/v1/email-suppressions", {
        method: "POST",
        headers: await auth(role),
        body: JSON.stringify({ email: "x@example.com" }),
      });
      expect(res.status).toBe(403);
    }
    const invalid = await makeApp(fixture()).request("/v1/email-suppressions", {
      method: "POST",
      headers: await auth(),
      body: JSON.stringify({ email: "not-an-email" }),
    });
    expect(invalid.status).toBe(400);
  });
});

describe("DELETE /v1/email-suppressions/:id", () => {
  it("removes a suppression and audits", async () => {
    const repos = fixture();
    const res = await makeApp(repos).request(`/v1/email-suppressions/${SUPP_ID}`, {
      method: "DELETE",
      headers: await auth(),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(repos.deleteEmailSuppression).toHaveBeenCalledWith(WS_ID, SUPP_ID);
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "email_suppression.deleted", targetId: SUPP_ID }),
    );
  });

  it("404s for unknown/cross-workspace entries and forbids viewers", async () => {
    const missing = fixture("owner", { getEmailSuppression: vi.fn().mockResolvedValue(null) });
    expect(
      (await makeApp(missing).request(`/v1/email-suppressions/${SUPP_ID}`, {
        method: "DELETE",
        headers: await auth(),
      })).status,
    ).toBe(404);

    const viewer = fixture("viewer");
    expect(
      (await makeApp(viewer).request(`/v1/email-suppressions/${SUPP_ID}`, {
        method: "DELETE",
        headers: await auth("viewer"),
      })).status,
    ).toBe(403);
  });
});
