/**
 * Pure e-mail template / deliverability tests: branded HTML layout, HTML
 * escaping, plain-text fallbacks, List-Unsubscribe headers, SMTP failure
 * classification (hard bounce vs auth/connection/soft bounce) and CSV/query
 * helper edge cases.
 */
import { describe, expect, it, vi } from "vitest";
import {
  channelTestEmailMessage,
  classifySmtpError,
  digestEmailMessage,
  digestSubject,
  escapeHtml,
  incidentEmailMessage,
  inviteEmailMessage,
  renderEmailLayout,
  sendEmail,
  subscribeEmailMessage,
  subscriberIncidentEmailMessage,
  testEmailMessage,
  unsubscribeHeaders,
} from "@staysgreen/mailer";
import {
  csvCell,
  deriveSubscriberStatus,
  parseSubscriberListQuery,
  parseSuppressionListQuery,
  subscribersToCsv,
} from "./subscriber-admin";

describe("escapeHtml", () => {
  it("escapes all HTML-sensitive characters", () => {
    expect(escapeHtml(`<a href="x" title='y'>&`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;",
    );
  });
});

describe("renderEmailLayout", () => {
  it("wraps content in the shared branded shell and escapes headings/preheaders", () => {
    const html = renderEmailLayout({
      preheader: "<b>pre</b>",
      heading: "Hi <there>",
      contentHtml: "<p>trusted</p>",
    });
    expect(html).toContain("Stays</span><span");
    expect(html).toContain("Green");
    expect(html).toContain("#16a34a");
    expect(html).toContain("<p>trusted</p>");
    expect(html).toContain("Hi &lt;there&gt;");
    expect(html).toContain("&lt;b&gt;pre&lt;/b&gt;");
    expect(html).not.toContain("<b>pre</b>");
  });
});

describe("inviteEmailMessage", () => {
  it("renders branded HTML, plain text and escapes workspace/role/url", () => {
    const msg = inviteEmailMessage(
      'Team <script>alert("x")</script>',
      "member",
      "/invite?token=abc&x=<y>",
    );
    expect(msg.subject).toContain("StaysGreen");
    expect(msg.subject).toContain('Team <script>alert("x")</script>');
    expect(msg.text).toContain('join the workspace "Team <script>alert("x")</script>"');
    expect(msg.text).toContain("/invite?token=abc&x=<y>");
    expect(msg.html).toContain("StaysGreen");
    expect(msg.html).toContain("Team &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(msg.html).not.toContain("<script>alert");
    expect(msg.html).toContain("href=\"/invite?token=abc&amp;x=&lt;y&gt;\"");
  });
});

describe("digestEmailMessage", () => {
  const base = {
    workspaceName: "Team <primary>",
    periodStart: new Date("2026-11-23T00:00:00Z"),
    monitors: [
      { name: "API <edge>", status: "up" as const, uptime7d: 99.95 },
      { name: "DB <primary>", status: "down" as const, uptime7d: 87.4 },
    ],
    incidents: [
      {
        monitorName: "DB <primary>",
        message: "<b>connection refused</b>",
        startedAt: new Date("2026-11-25T10:00:00Z"),
        resolvedAt: null,
      },
    ],
  };

  it("includes branded HTML, plain text and escapes all user content", () => {
    const msg = digestEmailMessage(base);
    expect(msg.subject).toBe(digestSubject("Team <primary>", 1, 2));
    expect(msg.subject).toContain("StaysGreen");
    expect(msg.text).toContain("- API <edge>: UP");
    expect(msg.text).toContain("Incidents opened this week:");
    expect(msg.text).toContain("— StaysGreen");
    expect(msg.html).toContain("StaysGreen");
    expect(msg.html).toContain("Team &lt;primary&gt;");
    expect(msg.html).toContain("API &lt;edge&gt;");
    expect(msg.html).toContain("DB &lt;primary&gt;");
    expect(msg.html).toContain("&lt;b&gt;connection refused&lt;/b&gt;");
    expect(msg.html).not.toContain("<b>connection refused</b>");
    expect(msg.html).toContain("&#9679;");
  });

  it("omits the monitor table when there are no monitors", () => {
    const empty = digestEmailMessage({
      workspaceName: "Empty",
      periodStart: new Date("2026-11-23T00:00:00Z"),
      monitors: [],
      incidents: [],
    });
    expect(empty.html).not.toContain("<table");
    expect(empty.text).toContain("No monitors in this workspace yet.");
  });
});

describe("monitor incident e-mail", () => {
  it("builds branded HTML + text and escapes monitor/error content", () => {
    const msg = incidentEmailMessage(
      { name: "API <prod>", target: "https://x.test/?a=<b>", type: "http" },
      "opened",
      '<script>"boom"</script>',
    );
    expect(msg.subject).toBe("[DOWN] API <prod> is down");
    expect(msg.text).toContain("API <prod>");
    expect(msg.text).toContain("Error: <script>\"boom\"</script>");
    expect(msg.html).toContain("StaysGreen");
    expect(msg.html).toContain("API &lt;prod&gt;");
    expect(msg.html).toContain("https://x.test/?a=&lt;b&gt;");
    expect(msg.html).not.toContain("<script>");
    expect(msg.html).toContain("&lt;script&gt;&quot;boom&quot;&lt;/script&gt;");
  });

  it("announces recovery without an error block", () => {
    const msg = incidentEmailMessage({ name: "API", target: "https://x.test", type: "http" }, "resolved", null);
    expect(msg.subject).toBe("[UP] API is back up");
    expect(msg.text).not.toContain("Error:");
    expect(msg.html).not.toContain("Error:");
    expect(msg.html).toContain("resolved");
  });
});

describe("status-page subscriber e-mails", () => {
  it("confirmation has visible links, escaping and List-Unsubscribe headers", () => {
    const msg = subscribeEmailMessage({
      pageName: 'Status <img src=x onerror=alert(1)>',
      pageUrl: "https://status.example.com/status",
      confirmUrl: "https://status.example.com/confirm/tok",
      unsubscribeUrl: "https://status.example.com/unsubscribe/tok",
    });
    expect(msg.subject).toContain("Confirm your subscription");
    expect(msg.html).toContain("StaysGreen");
    expect(msg.html).not.toContain("<img src=x");
    expect(msg.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(msg.html).toContain("https://status.example.com/unsubscribe/tok");
    expect(msg.text).toContain("https://status.example.com/confirm/tok");
    expect(msg.text).toContain("https://status.example.com/unsubscribe/tok");
    expect(msg.headers).toEqual({
      "List-Unsubscribe": "<https://status.example.com/unsubscribe/tok>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("incident notice includes List-Unsubscribe + visible unsubscribe and escapes error", () => {
    const msg = subscriberIncidentEmailMessage({
      pageName: "API <status>",
      pageUrl: "https://status.example.com/api",
      monitorName: 'DB "primary"',
      event: "opened",
      error: "<b>connection refused</b>",
      unsubscribeUrl: "https://status.example.com/unsubscribe/tok",
    });
    expect(msg.subject).toBe('[DOWN] DB "primary" — API <status> status page');
    expect(msg.html).toContain("StaysGreen");
    expect(msg.html).toContain("API &lt;status&gt;");
    expect(msg.html).toContain("DB &quot;primary&quot;");
    expect(msg.html).toContain("&lt;b&gt;connection refused&lt;/b&gt;");
    expect(msg.html).not.toContain("<b>connection refused</b>");
    expect(msg.text).toContain("Unsubscribe: https://status.example.com/unsubscribe/tok");
    expect(msg.headers?.["List-Unsubscribe"]).toBe(
      "<https://status.example.com/unsubscribe/tok>",
    );
    expect(msg.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("omits List-Unsubscribe headers when no unsubscribe URL exists", () => {
    expect(unsubscribeHeaders(null)).toBeUndefined();
    const msg = subscriberIncidentEmailMessage({
      pageName: "API",
      pageUrl: null,
      monitorName: "site",
      event: "resolved",
      error: null,
      unsubscribeUrl: null,
    });
    expect(msg.headers).toBeUndefined();
  });
});

describe("channelTestEmailMessage", () => {
  it("builds branded HTML + text and escapes the channel name", () => {
    const msg = channelTestEmailMessage('Ops <script>alert("x")</script>');
    expect(msg.subject).toBe('Test notification — Ops <script>alert("x")</script>');
    expect(msg.text).toContain('via the "Ops <script>alert("x")</script>" channel');
    expect(msg.html).toContain("StaysGreen");
    expect(msg.html).not.toContain("<script>");
    expect(msg.html).toContain("Ops &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
  });
});

describe("testEmailMessage", () => {
  it("renders branded HTML and plain text with escaped recipient/workspace", () => {
    const msg = testEmailMessage({
      recipientEmail: "me+<tag>@example.com",
      workspaceName: "Ops <prod>",
    });
    expect(msg.subject).toBe("StaysGreen test e-mail");
    expect(msg.text).toContain('workspace "Ops <prod>"');
    expect(msg.text).toContain("me+<tag>@example.com");
    expect(msg.html).toContain("StaysGreen");
    expect(msg.html).toContain("Ops &lt;prod&gt;");
    expect(msg.html).toContain("me+&lt;tag&gt;@example.com");
  });
});

describe("classifySmtpError", () => {
  it("flags clear permanent recipient rejections as hard bounces", () => {
    expect(
      classifySmtpError({
        responseCode: 550,
        response: "550 5.1.1 The email account that you tried to reach does not exist",
        code: "EENVELOPE",
      }),
    ).toEqual({ ok: false, error: "hard_bounce", hardBounce: true });
    expect(classifySmtpError({ responseCode: 550, message: "550 user unknown" }).hardBounce).toBe(true);
    expect(classifySmtpError({ code: "EENVELOPE", response: "551 5.1.2 mailbox disabled" }).hardBounce).toBe(true);
    expect(
      classifySmtpError({ rejected: ["bounced@example.com"], response: "550 5.1.1 no such user" }).hardBounce,
    ).toBe(true);
  });

  it("does not suppress on relay/policy/auth/connection/soft-bounce failures", () => {
    const relay = classifySmtpError({ responseCode: 550, response: "550 5.7.1 relay denied" });
    expect(relay.hardBounce).toBeFalsy();
    expect(relay.error).toBe("delivery_failed");
    expect(classifySmtpError({ code: "EAUTH", responseCode: 535, message: "auth failed" })).toEqual({
      ok: false,
      error: "auth_failed",
    });
    expect(classifySmtpError({ code: "ECONNECTION", message: "connect ETIMEDOUT" })).toEqual({
      ok: false,
      error: "connection_failed",
    });
    expect(classifySmtpError({ responseCode: 450, response: "450 try again later" })).toEqual({
      ok: false,
      error: "soft_bounce",
    });
    expect(classifySmtpError(new Error("unknown failure"))).toEqual({
      ok: false,
      error: "delivery_failed",
    });
  });

  it("never echoes raw SMTP response text in the result", () => {
    const result = classifySmtpError({
      responseCode: 535,
      message: "535 auth failed for secret-user with password hunter2",
    });
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(JSON.stringify(result)).not.toContain("secret-user");
  });
});

describe("sendEmail", () => {
  it("uses sendDetailed when available (passing headers)", async () => {
    const sendDetailed = vi.fn().mockResolvedValue({ ok: true });
    const send = vi.fn();
    const result = await sendEmail(
      { send, sendDetailed },
      "a@b.co",
      { subject: "s", text: "t", html: "<p>h</p>", headers: { "List-Unsubscribe": "<u>" } },
    );
    expect(result).toEqual({ ok: true });
    expect(send).not.toHaveBeenCalled();
    expect(sendDetailed).toHaveBeenCalledWith("a@b.co", {
      subject: "s",
      text: "t",
      html: "<p>h</p>",
      headers: { "List-Unsubscribe": "<u>" },
    });
  });

  it("falls back to send() for simple fakes, preserving html/headers/arity", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const basic = await sendEmail({ send }, "a@b.co", { subject: "s", text: "t", html: "<p>h</p>" });
    expect(basic).toEqual({ ok: true });
    expect(send).toHaveBeenLastCalledWith("a@b.co", "s", "t", "<p>h</p>");

    const withHeaders = await sendEmail({ send }, "a@b.co", {
      subject: "s",
      text: "t",
      html: "<p>h</p>",
      headers: { "List-Unsubscribe": "<u>" },
    });
    expect(withHeaders).toEqual({ ok: true });
    expect(send).toHaveBeenLastCalledWith("a@b.co", "s", "t", "<p>h</p>", {
      headers: { "List-Unsubscribe": "<u>" },
    });

    const textOnly = await sendEmail({ send: vi.fn().mockResolvedValue(false) }, "a@b.co", {
      subject: "s",
      text: "t",
    });
    expect(textOnly).toEqual({ ok: false, error: "delivery_failed" });
  });
});

describe("subscriber admin helpers", () => {
  it("derives status from timestamps", () => {
    expect(deriveSubscriberStatus({ confirmedAt: null, unsubscribedAt: null })).toBe("pending");
    expect(deriveSubscriberStatus({ confirmedAt: new Date(), unsubscribedAt: null })).toBe("confirmed");
    expect(
      deriveSubscriberStatus({ confirmedAt: new Date(), unsubscribedAt: new Date() }),
    ).toBe("unsubscribed");
  });

  it("escapes CSV cells and neutralizes formulas", () => {
    expect(csvCell("plain@example.com")).toBe("plain@example.com");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell(null)).toBe("");
  });

  it("builds RFC 4180 CSV with CRLF and trailing newline", () => {
    const csv = subscribersToCsv([
      {
        email: "a@example.com",
        status: "confirmed",
        confirmedAt: new Date("2026-02-01T00:00:00Z"),
        unsubscribedAt: null,
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
    expect(csv).toBe(
      "email,status,confirmed_at,unsubscribed_at,created_at\r\n" +
        "a@example.com,confirmed,2026-02-01T00:00:00.000Z,,2026-01-01T00:00:00.000Z\r\n",
    );
  });

  it("parses list queries with defaults and clamps limits", () => {
    expect(parseSubscriberListQuery({})).toEqual({
      ok: true,
      value: { status: "all", q: undefined, limit: 25, offset: 0 },
    });
    expect(parseSubscriberListQuery({ status: "pending", q: " x ", limit: "500", offset: "10" })).toEqual({
      ok: true,
      value: { status: "pending", q: "x", limit: 100, offset: 10 },
    });
    expect(parseSubscriberListQuery({ status: "nope" })).toEqual({ ok: false, error: "invalid_status" });
    expect(parseSubscriberListQuery({ limit: "1.5" })).toEqual({ ok: false, error: "invalid_query" });
    expect(parseSuppressionListQuery({ limit: "999" })).toEqual({
      ok: true,
      value: { q: undefined, limit: 200, offset: 0 },
    });
    expect(parseSuppressionListQuery({ offset: "-1" })).toEqual({
      ok: false,
      error: "invalid_query",
    });
  });
});
