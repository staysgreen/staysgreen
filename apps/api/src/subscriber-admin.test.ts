/**
 * Status-page subscriber administration routes: workspace isolation, role
 * checks (viewer read / admin+ mutations + export), search/filter/pagination,
 * safe CSV escaping, resend rate limit/suppression and audit events — all
 * against fake repositories.
 */
import { describe, expect, it, vi } from "vitest";
import type { Database, StatusPageSubscriber, StatusPageSubscriberAdminRow } from "@staysgreen/db";
import { createApp } from "./app";
import { signSession } from "./auth";
import type { Repos } from "./repositories";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const OTHER_WS = "77777777-7777-7777-7777-777777777777";
const PAGE_ID = "44444444-4444-4444-4444-444444444444";
const SUB_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const TOKEN = "b1b2b3b4-1111-2222-3333-444455556666";

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

function page(overrides: Record<string, unknown> = {}) {
  return {
    id: PAGE_ID,
    userId: USER_ID,
    workspaceId: WS_ID,
    slug: "status",
    name: "Status",
    logoUrl: null,
    accentColor: null,
    backgroundColor: null,
    announcement: null,
    showUpcomingMaintenance: false,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function adminRow(overrides: Partial<StatusPageSubscriberAdminRow> = {}): StatusPageSubscriberAdminRow {
  return {
    id: SUB_ID,
    statusPageId: PAGE_ID,
    email: "reader@example.com",
    confirmedAt: null,
    unsubscribedAt: null,
    createdAt: new Date("2026-01-02T10:00:00Z"),
    ...overrides,
  };
}

function fullRow(overrides: Partial<StatusPageSubscriber> = {}): StatusPageSubscriber {
  return {
    id: SUB_ID,
    statusPageId: PAGE_ID,
    email: "reader@example.com",
    token: TOKEN,
    confirmedAt: null,
    unsubscribedAt: null,
    createdAt: new Date("2026-01-02T10:00:00Z"),
    ...overrides,
  };
}

function fixture(role = "owner", overrides: Partial<Repos> = {}) {
  const repos = {
    getStatusPageById: vi.fn().mockResolvedValue(page()),
    getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role, createdAt: new Date() }),
    getWorkspace: vi.fn().mockResolvedValue({ id: WS_ID, name: "WS", createdAt: new Date() }),
    listWorkspacesForUser: vi.fn().mockResolvedValue([]),
    listStatusPageSubscribers: vi.fn().mockResolvedValue([adminRow()]),
    listStatusPageSubscribersForExport: vi.fn().mockResolvedValue([adminRow()]),
    countStatusPageSubscribers: vi
      .fn()
      .mockResolvedValue({ all: 3, confirmed: 1, pending: 1, unsubscribed: 1 }),
    countStatusPageSubscribersFiltered: vi.fn().mockResolvedValue(1),
    getStatusPageSubscriber: vi.fn().mockResolvedValue(fullRow()),
    unsubscribeStatusPageSubscriber: vi.fn().mockResolvedValue(adminRow({ unsubscribedAt: new Date("2026-02-01T00:00:00Z") })),
    deleteStatusPageSubscriber: vi.fn().mockResolvedValue(true),
    isEmailSuppressed: vi.fn().mockResolvedValue(false),
    addEmailSuppression: vi.fn().mockResolvedValue({
      suppression: {
        id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
        workspaceId: WS_ID,
        email: "reader@example.com",
        reason: "hard_bounce",
        createdBy: null,
        createdAt: new Date(),
      },
      created: true,
    }),
    insertAuditLog: vi.fn().mockResolvedValue(undefined),
    incrementRateLimitBucket: vi
      .fn()
      .mockResolvedValue({ count: 1, windowStart: new Date(), retryAfterSeconds: 600 }),
    decrementRateLimitBucket: vi.fn().mockResolvedValue(undefined),
    resetRateLimitBuckets: vi.fn().mockResolvedValue(undefined),
    insertAuthEvent: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as Repos;
  return repos;
}

async function authHeaders(role = "owner") {
  // x-workspace-id forces the middleware through getMember(ws, user).
  return {
    authorization: `Bearer ${await signSession(USER_ID, JWT_SECRET)}`,
    "x-workspace-id": WS_ID,
  };
}

function makeApp(repos: Repos, extra: Parameters<typeof createApp>[0] extends infer T ? Partial<T> : never = {}) {
  return createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, ...extra });
}

describe("GET /v1/status-pages/:id/subscribers", () => {
  it("lists subscribers without exposing tokens, with counts and filters", async () => {
    const repos = fixture("viewer");
    const app = makeApp(repos);
    const res = await app.request(
      `/v1/status-pages/${PAGE_ID}/subscribers?status=pending&q=reader&limit=10&offset=20`,
      { headers: await authHeaders("viewer") },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<Record<string, unknown>>;
      total: number;
      counts: { all: number };
      status: string;
      q: string;
      limit: number;
      offset: number;
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]!.status).toBe("pending");
    expect(body.items[0]).not.toHaveProperty("token");
    expect(JSON.stringify(body)).not.toContain(TOKEN);
    expect(body.counts).toEqual({ all: 3, confirmed: 1, pending: 1, unsubscribed: 1 });
    expect(body.total).toBe(1);
    expect(body).toMatchObject({ status: "pending", q: "reader", limit: 10, offset: 20 });
    expect(repos.listStatusPageSubscribers).toHaveBeenCalledWith(PAGE_ID, {
      status: "pending",
      q: "reader",
      limit: 10,
      offset: 20,
    });
    expect(repos.countStatusPageSubscribersFiltered).toHaveBeenCalledWith(PAGE_ID, {
      status: "pending",
      q: "reader",
    });
  });

  it("derives confirmed/unsubscribed status from timestamps", async () => {
    const repos = fixture("owner", {
      listStatusPageSubscribers: vi.fn().mockResolvedValue([
        adminRow({ id: "1", email: "c@x.co", confirmedAt: new Date("2026-02-01T00:00:00Z") }),
        adminRow({ id: "2", email: "u@x.co", confirmedAt: new Date("2026-02-01T00:00:00Z"), unsubscribedAt: new Date("2026-02-02T00:00:00Z") }),
      ]),
    });
    const res = await makeApp(repos).request(`/v1/status-pages/${PAGE_ID}/subscribers`, {
      headers: await authHeaders(),
    });
    const body = (await res.json()) as { items: Array<{ status: string }> };
    expect(body.items.map((i) => i.status)).toEqual(["confirmed", "unsubscribed"]);
  });

  it("validates query parameters", async () => {
    const app = makeApp(fixture());
    for (const qs of ["status=bogus", "limit=0", "limit=abc", "offset=-1"]) {
      const res = await app.request(`/v1/status-pages/${PAGE_ID}/subscribers?${qs}`, {
        headers: await authHeaders(),
      });
      expect(res.status).toBe(400);
    }
  });

  it("404s for pages in another workspace (cross-workspace isolation)", async () => {
    const repos = fixture("owner", {
      getStatusPageById: vi.fn().mockResolvedValue(page({ workspaceId: OTHER_WS })),
    });
    const res = await makeApp(repos).request(`/v1/status-pages/${PAGE_ID}/subscribers`, {
      headers: await authHeaders(),
    });
    expect(res.status).toBe(404);
    expect(repos.listStatusPageSubscribers).not.toHaveBeenCalled();
  });
});

describe("GET /v1/status-pages/:id/subscribers/export", () => {
  it("exports RFC 4180 CSV and neutralizes formula cells (admin+)", async () => {
    const repos = fixture("admin", {
      listStatusPageSubscribersForExport: vi.fn().mockResolvedValue([
        adminRow({
          email: '=cmd("evil"),x@example.com',
          confirmedAt: new Date("2026-02-01T00:00:00Z"),
        }),
      ]),
    });
    const res = await makeApp(repos).request(
      `/v1/status-pages/${PAGE_ID}/subscribers/export?status=confirmed&q=a`,
      { headers: await authHeaders("admin") },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain('attachment; filename="status-subscribers-');
    const csv = await res.text();
    expect(csv.split("\r\n")[0]).toBe("email,status,confirmed_at,unsubscribed_at,created_at");
    expect(csv).toContain("\"'=cmd(\"\"evil\"\"),x@example.com\",confirmed,2026-02-01T00:00:00.000Z,,");
    expect(repos.listStatusPageSubscribersForExport).toHaveBeenCalledWith(PAGE_ID, {
      status: "confirmed",
      q: "a",
    });
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "status_page_subscribers.exported" }),
    );
  });

  it("forbids viewer/member exports", async () => {
    for (const role of ["viewer", "member"]) {
      const repos = fixture(role);
      const res = await makeApp(repos).request(`/v1/status-pages/${PAGE_ID}/subscribers/export`, {
        headers: await authHeaders(role),
      });
      expect(res.status).toBe(403);
    }
  });

  it("404s cross-workspace pages", async () => {
    const repos = fixture("owner", {
      getStatusPageById: vi.fn().mockResolvedValue(page({ workspaceId: OTHER_WS })),
    });
    const res = await makeApp(repos).request(`/v1/status-pages/${PAGE_ID}/subscribers/export`, {
      headers: await authHeaders(),
    });
    expect(res.status).toBe(404);
  });
});

describe("POST .../:subscriberId/resend-confirmation", () => {
  const resendUrl = `/v1/status-pages/${PAGE_ID}/subscribers/${SUB_ID}/resend-confirmation`;

  it("resends a pending confirmation with unsubscribe headers and audits", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const repos = fixture("admin");
    const app = makeApp(repos, {
      mailer: { send } as never,
      statuspagePublicUrl: "https://status.example.com",
    });
    const res = await app.request(resendUrl, {
      method: "POST",
      headers: await authHeaders("admin"),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    const [to, subject, , html, options] = send.mock.calls[0] as unknown as [
      string,
      string,
      string,
      string,
      { headers: Record<string, string> },
    ];
    expect(to).toBe("reader@example.com");
    expect(subject).toContain("Confirm your subscription");
    expect(html).toContain("StaysGreen");
    expect(options.headers["List-Unsubscribe"]).toContain(`https://status.example.com/unsubscribe/${TOKEN}`);
    expect(options.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "status_page_subscriber.confirmation_resent",
        targetId: SUB_ID,
      }),
    );
  });

  it("requires admin+", async () => {
    const repos = fixture("member");
    const res = await makeApp(repos, { mailer: { send: vi.fn() } as never }).request(resendUrl, {
      method: "POST",
      headers: await authHeaders("member"),
    });
    expect(res.status).toBe(403);
  });

  it("returns 409 for confirmed or unsubscribed subscribers", async () => {
    for (const row of [
      fullRow({ confirmedAt: new Date() }),
      fullRow({ unsubscribedAt: new Date() }),
    ]) {
      const repos = fixture("admin", { getStatusPageSubscriber: vi.fn().mockResolvedValue(row) });
      const res = await makeApp(repos, {
        mailer: { send: vi.fn() } as never,
        statuspagePublicUrl: "https://status.example.com",
      }).request(resendUrl, { method: "POST", headers: await authHeaders("admin") });
      expect(res.status).toBe(409);
    }
  });

  it("returns 503 without SMTP or STATUSPAGE_PUBLIC_URL", async () => {
    const noSmtp = await makeApp(fixture("owner"), { statuspagePublicUrl: "https://s.example.com" }).request(
      resendUrl,
      { method: "POST", headers: await authHeaders() },
    );
    expect(noSmtp.status).toBe(503);
    expect(await noSmtp.json()).toEqual({ error: "smtp_not_configured" });

    const noUrl = await makeApp(fixture("owner"), { mailer: { send: vi.fn() } as never }).request(resendUrl, {
      method: "POST",
      headers: await authHeaders(),
    });
    expect(noUrl.status).toBe(503);
    expect(await noUrl.json()).toEqual({ error: "statuspage_url_not_configured" });
  });

  it("refuses suppressed addresses without sending", async () => {
    const send = vi.fn();
    const repos = fixture("owner", { isEmailSuppressed: vi.fn().mockResolvedValue(true) });
    const res = await makeApp(repos, {
      mailer: { send } as never,
      statuspagePublicUrl: "https://status.example.com",
    }).request(resendUrl, { method: "POST", headers: await authHeaders() });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "email_suppressed" });
    expect(send).not.toHaveBeenCalled();
  });

  it("enforces the resend rate limiter (429 + Retry-After)", async () => {
    const consume = vi.fn().mockResolvedValue({
      allowed: false,
      limit: 3,
      count: 4,
      remaining: 0,
      retryAfterSeconds: 321,
      resetAt: new Date(),
    });
    const repos = fixture("owner");
    const res = await makeApp(repos, {
      mailer: { send: vi.fn().mockResolvedValue(true) } as never,
      statuspagePublicUrl: "https://status.example.com",
      resendLimiter: { consume },
    }).request(resendUrl, { method: "POST", headers: await authHeaders() });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate_limited" });
    expect(res.headers.get("retry-after")).toBe("321");
    expect(consume).toHaveBeenCalledWith(`${WS_ID}:${PAGE_ID}:${SUB_ID}`);
  });

  it("auto-suppresses on a hard-bounce result and returns a sanitized error", async () => {
    const repos = fixture("owner");
    const mailer = {
      send: vi.fn(),
      sendDetailed: vi.fn().mockResolvedValue({ ok: false, error: "hard_bounce", hardBounce: true }),
    };
    const res = await makeApp(repos, {
      mailer: mailer as never,
      statuspagePublicUrl: "https://status.example.com",
    }).request(resendUrl, { method: "POST", headers: await authHeaders() });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: "hard_bounce" });
    expect(repos.addEmailSuppression).toHaveBeenCalledWith({
      workspaceId: WS_ID,
      email: "reader@example.com",
      reason: "hard_bounce",
      createdBy: null,
    });
  });

  it("404s unknown or cross-workspace subscribers", async () => {
    const repos = fixture("owner", { getStatusPageSubscriber: vi.fn().mockResolvedValue(null) });
    const res = await makeApp(repos, {
      mailer: { send: vi.fn() } as never,
      statuspagePublicUrl: "https://status.example.com",
    }).request(resendUrl, { method: "POST", headers: await authHeaders() });
    expect(res.status).toBe(404);
  });
});

describe("POST .../:subscriberId/unsubscribe", () => {
  const url = `/v1/status-pages/${PAGE_ID}/subscribers/${SUB_ID}/unsubscribe`;

  it("unsubscribes and audits once (idempotent)", async () => {
    const repos = fixture("admin");
    const res = await makeApp(repos).request(url, { method: "POST", headers: await authHeaders("admin") });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; subscriber: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.subscriber.status).toBe("unsubscribed");
    expect(body.subscriber).not.toHaveProperty("token");
    expect(repos.unsubscribeStatusPageSubscriber).toHaveBeenCalledWith(PAGE_ID, SUB_ID);
    expect(repos.insertAuditLog).toHaveBeenCalledTimes(1);
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "status_page_subscriber.unsubscribed", targetId: SUB_ID }),
    );
  });

  it("does not duplicate audit for an already-unsubscribed row", async () => {
    const repos = fixture("admin", {
      getStatusPageSubscriber: vi.fn().mockResolvedValue(fullRow({ unsubscribedAt: new Date() })),
    });
    const res = await makeApp(repos).request(url, { method: "POST", headers: await authHeaders("admin") });
    expect(res.status).toBe(200);
    expect(repos.insertAuditLog).not.toHaveBeenCalled();
  });

  it("forbids members/viewers and 404s missing rows", async () => {
    for (const role of ["member", "viewer"]) {
      const res = await makeApp(fixture(role)).request(url, { method: "POST", headers: await authHeaders(role) });
      expect(res.status).toBe(403);
    }
    const missing = fixture("owner", { getStatusPageSubscriber: vi.fn().mockResolvedValue(null) });
    const res = await makeApp(missing).request(url, { method: "POST", headers: await authHeaders() });
    expect(res.status).toBe(404);
  });
});

describe("DELETE .../:subscriberId", () => {
  const url = `/v1/status-pages/${PAGE_ID}/subscribers/${SUB_ID}`;

  it("deletes and audits", async () => {
    const repos = fixture("owner");
    const res = await makeApp(repos).request(url, { method: "DELETE", headers: await authHeaders() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(repos.deleteStatusPageSubscriber).toHaveBeenCalledWith(PAGE_ID, SUB_ID);
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "status_page_subscriber.deleted", targetId: SUB_ID }),
    );
  });

  it("returns 404 when the delete misses (race) and forbids member", async () => {
    const race = fixture("owner", {
      deleteStatusPageSubscriber: vi.fn().mockResolvedValue(false),
    });
    expect(
      (await makeApp(race).request(url, { method: "DELETE", headers: await authHeaders() })).status,
    ).toBe(404);

    const member = fixture("member");
    expect(
      (await makeApp(member).request(url, { method: "DELETE", headers: await authHeaders("member") })).status,
    ).toBe(403);
  });
});
