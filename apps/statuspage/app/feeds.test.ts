import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ATOM_CONTENT_TYPE, RSS_CONTENT_TYPE, feedHeaders, feedResponse } from "./feeds";

const headersMock = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ headers: headersMock }));
vi.mock("next/navigation", () => ({ notFound: vi.fn() }));

const fetchMock = vi.fn();

function withHost(host: string | null) {
  headersMock.mockResolvedValue({
    get: (name: string) => (name === "host" ? host : null),
  });
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("PRIMARY_STATUSPAGE_DOMAINS", "status.example.com");
  headersMock.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("feed response headers", () => {
  it("sets explicit content type, cache and CORS headers", () => {
    expect(feedHeaders(RSS_CONTENT_TYPE)).toEqual({
      "content-type": "application/rss+xml; charset=utf-8",
      "cache-control": "public, max-age=60",
      "access-control-allow-origin": "*",
    });
    expect(feedHeaders(ATOM_CONTENT_TYPE)["content-type"]).toBe(
      "application/atom+xml; charset=utf-8",
    );
  });

  it("returns a plain-text 404 for missing feeds", async () => {
    const res = feedResponse(null, RSS_CONTENT_TYPE);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/plain");
  });
});

describe("statuspage feed routes", () => {
  it("proxies the RSS feed for /:slug/feed.xml with cache and CORS headers", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<rss/>", { status: 200 }));
    const { GET } = await import("./[slug]/feed.xml/route");
    const res = await GET(new Request("http://localhost/acme/feed.xml"), {
      params: Promise.resolve({ slug: "acme" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.text()).toBe("<rss/>");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/v1/public/status-pages/acme/feed"),
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("proxies the Atom feed for /:slug/atom.xml and 404s unknown slugs", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<feed/>", { status: 200 }));
    const { GET } = await import("./[slug]/atom.xml/route");
    const res = await GET(new Request("http://localhost/acme/atom.xml"), {
      params: Promise.resolve({ slug: "acme" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/atom+xml; charset=utf-8");
    expect(await res.text()).toBe("<feed/>");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/v1/public/status-pages/acme/atom"),
      expect.objectContaining({ cache: "no-store" }),
    );

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    const missing = await GET(new Request("http://localhost/nope/atom.xml"), {
      params: Promise.resolve({ slug: "nope" }),
    });
    expect(missing.status).toBe(404);
  });

  it("routes custom-domain root /atom.xml through the domain lookup", async () => {
    withHost("status.acme.test");
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ slug: "acme", name: "Acme" }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response("<atom/>", { status: 200 }));
    const { GET } = await import("./atom.xml/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/atom+xml; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(await res.text()).toBe("<atom/>");
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toContain("/v1/public/domains/status.acme.test");
    expect(urls[1]).toContain("/v1/public/status-pages/acme/atom");
  });

  it("routes custom-domain root /feed.xml through the domain lookup", async () => {
    withHost("status.acme.test");
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ slug: "acme", name: "Acme" }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response("<rss/>", { status: 200 }));
    const { GET } = await import("./feed.xml/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    expect(await res.text()).toBe("<rss/>");
  });

  it("404s root feeds on primary hosts and unverified custom domains", async () => {
    withHost("status.example.com");
    const { GET: atomRoot } = await import("./atom.xml/route");
    expect((await atomRoot()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();

    withHost("unknown.example.test");
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 404 }));
    const { GET: rssRoot } = await import("./feed.xml/route");
    expect((await rssRoot()).status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
