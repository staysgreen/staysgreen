import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NotFound from "./not-found";

const headersMock = vi.hoisted(() => vi.fn());
const notFoundMock = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);

vi.mock("next/headers", () => ({ headers: headersMock }));
vi.mock("next/navigation", () => ({ notFound: notFoundMock }));

const fetchMock = vi.fn();

function withHost(host: string | null) {
  headersMock.mockResolvedValue({
    get: (name: string) => (name === "host" ? host : null),
  });
}

async function loadStatusHome() {
  return (await import("./page")).default;
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("PRIMARY_STATUSPAGE_DOMAINS", "status.example.com,www.status.example.com");
  headersMock.mockReset();
  notFoundMock.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("NotFound", () => {
  it("shows the staysgreen logo above the 404 message", () => {
    const html = renderToStaticMarkup(NotFound());
    expect(html).toContain('src="/brand/wordmark.svg"');
    expect(html).toContain('alt="staysgreen"');
    expect(html).toContain("Status page not found");
  });
});

describe("StatusHome root route", () => {
  it("renders the landing placeholder on a primary host without hitting the API", async () => {
    withHost("status.example.com");
    const StatusHome = await loadStatusHome();
    const result = await StatusHome({ searchParams: Promise.resolve({}) });
    expect(renderToStaticMarkup(result)).toContain("Status Pages");
    expect(notFoundMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders 404 for an unverified/unknown custom domain instead of the landing page", async () => {
    withHost("status.acme.test");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "not_found" }), { status: 404 }),
    );
    const StatusHome = await loadStatusHome();
    await expect(StatusHome({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(notFoundMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/v1/public/domains/status.acme.test"),
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("renders the status page for a verified custom domain", async () => {
    withHost("status.acme.test");
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ slug: "acme", name: "Acme" }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            slug: "acme",
            name: "Acme",
            logoUrl: null,
            accentColor: null,
            backgroundColor: null,
            monitors: [],
            groups: [],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            monitors: [],
            incidents: { items: [], page: 1, pageSize: 20, hasMore: false },
          }),
          { status: 200 },
        ),
      );

    const StatusHome = await loadStatusHome();
    const result = await StatusHome({ searchParams: Promise.resolve({}) });
    expect(result).toBeTruthy();
    expect(notFoundMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
