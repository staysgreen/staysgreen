import { describe, expect, it } from "vitest";
import {
  ATOM_CONTENT_TYPE,
  FEED_LIMIT,
  FEED_UPDATE_LIMIT,
  RSS_CONTENT_TYPE,
  buildStatusFeedAtom,
  buildStatusFeedRss,
  escapeXml,
  feedHeaders,
  formatDuration,
  statusPageUrl,
  toRfc822,
  type FeedIncident,
  type FeedInput,
  type FeedMaintenance,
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

  it("caps the incident items at 30", () => {
    const many = Array.from({ length: 50 }, (_, i) => incident({ id: `i-${i}`, startedAt: new Date(Date.UTC(2026, 0, 1, i)).toISOString(), resolvedAt: null }));
    const xml = buildStatusFeedRss({ ...input, incidents: many });
    expect(xml.match(/<item>/g)).toHaveLength(FEED_LIMIT);
  });
});

describe("enriched feeds (maintenance, announcements, incident updates)", () => {
  const updates = [
    {
      id: "u2",
      status: "monitoring",
      message: "Recovered & watching",
      createdAt: "2026-12-01T09:15:00.000Z",
      authorName: "Ada",
    },
    {
      id: "u1",
      status: "investigating",
      message: "Looking into <errors>",
      createdAt: "2026-12-01T08:10:00.000Z",
      authorName: null,
    },
  ];
  const occurrences: FeedMaintenance[] = [
    {
      windowId: "w-active",
      name: "Upgrade & restart",
      startsAt: "2026-12-02T11:00:00.000Z",
      endsAt: "2026-12-02T13:00:00.000Z",
      recurrence: "none",
      status: "active",
    },
    {
      windowId: "w-next",
      name: "Weekly DB maintenance",
      startsAt: "2026-12-03T02:00:00.000Z",
      endsAt: "2026-12-03T03:00:00.000Z",
      recurrence: "weekly",
      status: "upcoming",
    },
  ];
  const enriched = {
    pageName: "Acme Status",
    slug: "acme",
    publicUrlBase: "https://status.example.com",
    incidents: [incident({ updates })],
    occurrences,
    announcement: "Holiday support hours <updated>",
    announcementAt: "2026-11-30T00:00:00.000Z",
    now: NOW,
  };

  it("includes maintenance, announcement and incident update items in RSS", () => {
    const xml = buildStatusFeedRss(enriched);
    expect(xml).toContain("<title>Maintenance in progress: Upgrade &amp; restart</title>");
    expect(xml).toContain("<title>Scheduled maintenance: Weekly DB maintenance</title>");
    expect(xml).toContain("<title>Announcement from Acme Status</title>");
    expect(xml).toContain("Holiday support hours &lt;updated&gt;");
    expect(xml).toContain("<title>API Gateway: investigating</title>");
    expect(xml).toContain("<title>API Gateway: monitoring</title>");
    expect(xml).toContain("Looking into &lt;errors&gt;");
    expect(xml).toContain("Recovered &amp; watching");
    expect(xml).toContain("<category>maintenance</category>");
    expect(xml).toContain("<category>announcement</category>");
    expect(xml).toContain("<category>incident-update</category>");
    // incident description also embeds the timeline
    expect(xml).toContain("Updates:");
    expect(xml).toContain("[investigating]");
    // stable guids: incidents keep their id; other entries get deterministic ids
    expect(xml).toContain('<guid isPermaLink="false">i1</guid>');
    expect(xml).toContain('<guid isPermaLink="false">maintenance:w-active:2026-12-02T11:00:00.000Z</guid>');
    expect(xml).toContain(
      '<guid isPermaLink="false">maintenance:w-next:2026-12-03T02:00:00.000Z</guid>',
    );
    expect(xml).toContain('<guid isPermaLink="false">i1:update:u1</guid>');
    expect(xml).toMatch(/<guid isPermaLink="false">announcement:acme:[a-z0-9]+<\/guid>/);
  });

  it("emits stable announcement guids across calls and orders entries deterministically", () => {
    const a = buildStatusFeedRss(enriched);
    const b = buildStatusFeedRss({ ...enriched });
    expect(a).toBe(b);
    // same announcement text -> same guid
    const guid = (xml: string) => xml.match(/<guid isPermaLink="false">announcement:[^<]+<\/guid>/)?.[0];
    expect(guid(a)).toBeTruthy();
    expect(guid(a)).toBe(guid(b));
    // changed announcement text -> new guid
    const changed = buildStatusFeedRss({ ...enriched, announcement: "Different text" });
    expect(guid(changed)).not.toBe(guid(a));
  });

  it("orders entries newest-first with guid as deterministic tie-breaker", () => {
    const xml = buildStatusFeedRss({
      ...enriched,
      incidents: [
        incident({ id: "b", startedAt: "2026-12-01T10:00:00.000Z", resolvedAt: null }),
        incident({ id: "a", startedAt: "2026-12-01T10:00:00.000Z", resolvedAt: null }),
      ],
      occurrences: [],
      announcement: null,
    });
    expect(xml.indexOf(">a<")).toBeLessThan(xml.indexOf(">b<"));
  });

  it("caps separate incident-update items while still embedding updates in incidents", () => {
    const manyUpdates = Array.from({ length: 40 }, (_, i) => ({
      id: `u-${i}`,
      status: "monitoring",
      message: `update ${i}`,
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
    }));
    const xml = buildStatusFeedRss({
      ...enriched,
      incidents: [incident({ updates: manyUpdates })],
      occurrences: [],
      announcement: null,
    });
    expect(xml).toContain("<title>API Gateway: monitoring</title>");
    // 1 incident + FEED_UPDATE_LIMIT update entries
    expect(xml.match(/<item>/g)).toHaveLength(1 + FEED_UPDATE_LIMIT);
    expect(xml).toContain("[monitoring]");
  });

  it("strips XML 1.0 control characters and keeps tabs/newlines", () => {
    expect(escapeXml("a\u0000b\u0008c\u000bd\te\nf")).toBe("abcd\te\nf");
    expect(escapeXml("\u0001\u0002")).toBe("");
  });
});

describe("buildStatusFeedAtom", () => {
  const input: FeedInput = {
    pageName: "Acme & Co",
    slug: "acme",
    publicUrlBase: "https://status.example.com",
    incidents: [
      incident({
        updates: [
          { id: "u1", status: "investigating", message: "Looking & checking", createdAt: "2026-12-01T08:10:00.000Z", authorName: "Ada" },
        ],
      }),
    ],
    occurrences: [
      {
        windowId: "w1",
        name: "DB upgrade",
        startsAt: "2026-12-03T02:00:00.000Z",
        endsAt: "2026-12-03T03:00:00.000Z",
        recurrence: "weekly",
        status: "upcoming",
      },
    ],
    announcement: "Hello <world>",
    announcementAt: "2026-11-30T00:00:00.000Z",
    now: NOW,
  };

  it("builds a valid Atom 1.0 feed with self link, ids and RFC 3339 dates", () => {
    const xml = buildStatusFeedAtom(input);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
    expect(xml).toContain("<title>Acme &amp; Co</title>");
    expect(xml).toContain('<id>urn:staysgreen:status-page:acme</id>');
    expect(xml).toContain(
      '<link href="https://status.example.com/acme/atom.xml" rel="self" type="application/atom+xml"/>',
    );
    expect(xml).toContain(
      '<link href="https://status.example.com/acme/feed.xml" rel="alternate" type="application/rss+xml"/>',
    );
    expect(xml).toContain("<updated>2026-12-03T02:00:00.000Z</updated>");
    expect(xml).toContain("<entry>");
    expect(xml).toContain("<id>urn:staysgreen:incident:i1</id>");
    expect(xml).toContain("<id>urn:staysgreen:incident-update:i1%3Au1</id>");
    expect(xml).toContain("<id>urn:staysgreen:maintenance:w1%3A2026-12-03T02%3A00%3A00.000Z</id>");
    expect(xml).toContain("Hello &lt;world&gt;");
    expect(xml).toContain("Looking &amp; checking");
    expect(xml).toContain('<category term="maintenance"/>');
    expect(xml).not.toContain("<pubDate>");
  });

  it("uses now for an empty Atom feed and builds stable ids", () => {
    const empty = buildStatusFeedAtom({ ...input, incidents: [], occurrences: [], announcement: null });
    expect(empty).toContain("<updated>2026-12-02T12:00:00.000Z</updated>");
    expect(empty).not.toContain("<entry>");
    expect(buildStatusFeedAtom(input)).toBe(buildStatusFeedAtom(input));
  });
});

describe("feedHeaders", () => {
  it("sets XML content type, public caching and permissive CORS", () => {
    expect(feedHeaders(RSS_CONTENT_TYPE)).toEqual({
      "content-type": "application/rss+xml; charset=utf-8",
      "cache-control": "public, max-age=60",
      "access-control-allow-origin": "*",
    });
    expect(feedHeaders(ATOM_CONTENT_TYPE)["content-type"]).toBe("application/atom+xml; charset=utf-8");
  });
});
