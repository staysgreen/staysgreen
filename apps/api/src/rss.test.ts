import { describe, expect, it } from "vitest";
import {
  buildStatusFeedRss,
  escapeXml,
  formatDuration,
  statusPageUrl,
  toRfc822,
  type FeedIncident,
} from "./rss";

const NOW = new Date("2026-12-02T12:00:00.000Z");

function incident(overrides: Partial<FeedIncident> = {}): FeedIncident {
  return {
    id: "i1",
    monitorName: "API Gateway",
    message: "Health endpoint returned 503",
    startedAt: "2026-12-01T08:00:00.000Z",
    resolvedAt: "2026-12-01T09:30:00.000Z",
    ...overrides,
  };
}

describe("escapeXml", () => {
  it("escapes XML special characters", () => {
    expect(escapeXml(`& < > " ' áéí`)).toBe("&amp; &lt; &gt; &quot; &apos; áéí");
  });

  it("escapes double-escaped ampersands correctly (no double encoding)", () => {
    expect(escapeXml("AT&T")).toBe("AT&amp;T");
    expect(escapeXml("&amp;")).toBe("&amp;amp;");
  });
});

describe("toRfc822", () => {
  it("formats dates as RFC-822 (IMF-fixdate with GMT)", () => {
    expect(toRfc822(new Date("2026-12-02T09:05:07.000Z"))).toBe("Wed, 02 Dec 2026 09:05:07 GMT");
    expect(toRfc822(new Date("2026-01-05T23:59:59.000Z"))).toBe("Mon, 05 Jan 2026 23:59:59 GMT");
  });
});

describe("formatDuration", () => {
  it("formats compact human durations", () => {
    expect(formatDuration(500)).toBe("1s");
    expect(formatDuration(45 * 60_000)).toBe("45m");
    expect(formatDuration(5.5 * 3_600_000)).toBe("5h 30m");
    expect(formatDuration(51 * 3_600_000)).toBe("2d 3h");
  });
});

describe("statusPageUrl", () => {
  it("builds an absolute URL from the public base", () => {
    expect(statusPageUrl("acme", "https://status.example.com")).toBe("https://status.example.com/acme");
    // trailing slash on the base is tolerated
    expect(statusPageUrl("acme", "https://status.example.com/")).toBe("https://status.example.com/acme");
  });

  it("falls back to a relative self-link without a base", () => {
    expect(statusPageUrl("acme", null)).toBe("/acme");
  });
});

describe("buildStatusFeedRss", () => {
  const input = {
    pageName: "Acme Status",
    slug: "acme",
    publicUrlBase: "https://status.example.com",
    incidents: [
      incident(),
      incident({
        id: "i2",
        monitorName: "Checkout <Service> & \"Payments\"",
        message: null,
        startedAt: "2026-12-02T10:00:00.000Z",
        resolvedAt: null,
      }),
    ],
    now: NOW,
  };

  it("builds a well-formed RSS 2.0 channel from the page", () => {
    const xml = buildStatusFeedRss(input);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<rss version="2.0">');
    expect(xml).toContain("<title>Acme Status</title>");
    expect(xml).toContain("<link>https://status.example.com/acme</link>");
    expect(xml).toContain("<description>Service status updates for Acme Status</description>");
    expect(xml).toContain("<language>en</language>");
    expect(xml).toContain("<lastBuildDate>Wed, 02 Dec 2026 10:00:00 GMT</lastBuildDate>");
    expect(xml).toContain("</rss>");
  });

  it("emits one item per incident with title, pubDate, guid and link", () => {
    const xml = buildStatusFeedRss(input);
    // resolved incident: pubDate is resolvedAt, title announces recovery
    expect(xml).toContain("<title>API Gateway: monitoring resumed</title>");
    expect(xml).toContain("<pubDate>Tue, 01 Dec 2026 09:30:00 GMT</pubDate>");
    expect(xml).toContain('<guid isPermaLink="false">i1</guid>');
    // ongoing incident: pubDate is startedAt, title carries the message
    expect(xml).toContain("<title>Checkout &lt;Service&gt; &amp; &quot;Payments&quot;: incident opened</title>");
    expect(xml).toContain("<pubDate>Wed, 02 Dec 2026 10:00:00 GMT</pubDate>");
    expect(xml).toContain('<guid isPermaLink="false">i2</guid>');
    // every item links to the page
    expect(xml.match(/<link>https:\/\/status\.example\.com\/acme<\/link>/g)).toHaveLength(3); // channel + 2 items
  });

  it("puts the newest item first (resolvedAt wins over startedAt for ordering)", () => {
    const xml = buildStatusFeedRss(input);
    expect(xml.indexOf("i2")).toBeLessThan(xml.indexOf("i1"));
  });

  it("builds a description with start/end/duration + status", () => {
    const xml = buildStatusFeedRss(input);
    expect(xml).toContain("Status: resolved");
    expect(xml).toContain("Started: 2026-12-01T08:00:00.000Z");
    expect(xml).toContain("Ended: 2026-12-01T09:30:00.000Z");
    expect(xml).toContain("Duration: 1h 30m");
    expect(xml).toContain("Status: ongoing");
    expect(xml).toContain("Ongoing");
  });

  it("escapes & < > \" ' in page names and messages", () => {
    const xml = buildStatusFeedRss({
      ...input,
      pageName: `Acme & <Co> "status" 'page'`,
      incidents: [incident({ message: "HTTP 503 & <b>internal</b> error" })],
    });
    expect(xml).toContain("<title>Acme &amp; &lt;Co&gt; &quot;status&quot; &apos;page&apos;</title>");
    expect(xml).toContain("<description>Service status updates for Acme &amp; &lt;Co&gt; &quot;status&quot; &apos;page&apos;</description>");
    expect(xml).toContain("HTTP 503 &amp; &lt;b&gt;internal&lt;/b&gt; error");
  });

  it("links public postmortems to their dedicated page without embedding the body", () => {
    const xml = buildStatusFeedRss({
      ...input,
      incidents: [
        incident({
          rootCause: "Bad deploy",
          postmortemPublishedAt: "2026-12-01T10:00:00.000Z",
        }),
      ],
    });
    expect(xml).toContain("Root cause: Bad deploy");
    expect(xml).toContain("Postmortem: https://status.example.com/acme/postmortems/i1");
    expect(xml).not.toContain("Postmortem body");
  });

  it("omits the postmortem link when there is no public postmortem", () => {
    const xml = buildStatusFeedRss({
      ...input,
      incidents: [incident({ rootCause: "Bad deploy", postmortemPublishedAt: null })],
    });
    expect(xml).not.toContain("Postmortem:");
  });

  it("renders an empty channel (no items) with lastBuildDate = now", () => {
    const xml = buildStatusFeedRss({ ...input, incidents: [] });
    expect(xml).not.toContain("<item>");
    expect(xml).toContain("<lastBuildDate>Wed, 02 Dec 2026 12:00:00 GMT</lastBuildDate>");
  });

  it("caps the feed at 30 items", () => {
    const many = Array.from({ length: 50 }, (_, i) => incident({ id: `i-${i}`, startedAt: new Date(Date.UTC(2026, 0, 1, i)).toISOString(), resolvedAt: null }));
    const xml = buildStatusFeedRss({ ...input, incidents: many });
    expect(xml.match(/<item>/g)).toHaveLength(30);
  });
});
