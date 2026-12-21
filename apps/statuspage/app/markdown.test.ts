import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownLite, safeMarkdownHref } from "./markdown";

function render(source: string): string {
  return renderToStaticMarkup(createElement(MarkdownLite, { source }));
}

describe("safeMarkdownHref", () => {
  it("allows http, https and mailto links", () => {
    expect(safeMarkdownHref("https://example.com/a?b=1&c=2")).toBe("https://example.com/a?b=1&c=2");
    expect(safeMarkdownHref("http://example.com")).toBe("http://example.com");
    expect(safeMarkdownHref("mailto:support@example.com")).toBe("mailto:support@example.com");
  });

  it("rejects javascript, data, relative and malformed links", () => {
    for (const url of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "/relative",
      "//evil.example",
      "https://example.com/\"onmouseover=alert(1)",
      "https://example.com/ path",
      "vbscript:msgbox(1)",
      "",
    ]) {
      expect(safeMarkdownHref(url)).toBeNull();
    }
  });
});

describe("MarkdownLite", () => {
  it("renders the supported markdown subset", () => {
    const html = render(
      [
        "# Incident overview",
        "",
        "**Bold** and *italic* and `code` with a [link](https://example.com/docs).",
        "",
        "- first",
        "- second",
        "",
        "1. one",
        "2. two",
        "",
        "```",
        "const x = <tag>;",
        "```",
        "",
        "## Details",
      ].join("\n"),
    );
    expect(html).toContain("<h3>Incident overview</h3>");
    expect(html).toContain("<strong>Bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain('<code class="sp-md-code">code</code>');
    expect(html).toContain('href="https://example.com/docs"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain("<ul><li>first</li><li>second</li></ul>");
    expect(html).toContain("<ol><li>one</li><li>two</li></ol>");
    expect(html).toContain("<pre class=\"sp-md-pre\"><code>const x = &lt;tag&gt;;</code></pre>");
    expect(html).toContain("<h4>Details</h4>");
  });

  it("escapes raw HTML instead of rendering it (no XSS)", () => {
    const html = render(
      `<script>alert("x")</script>\n\n<img src=x onerror=alert(1)>\n\n<b>not bold</b> <svg/onload=alert(1)>`,
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<b>not bold</b>");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("escapes HTML inside emphasis, code spans and link labels", () => {
    const html = render(`**<i>bold</i>** [<script>x</script>](https://ok.example) \`<b>c</b>\``);
    expect(html).not.toContain("<i>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;i&gt;bold&lt;/i&gt;");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
  });

  it("renders unsafe markdown links as literal text", () => {
    const html = render(`[click](javascript:alert(1)) and [data](data:text/html,x)`);
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('href="data:');
    expect(html).toContain("[click](javascript:alert(1))");
  });

  it("leaves an unclosed code fence as a code block without throwing", () => {
    const html = render("```\n<a>\nstill code");
    expect(html).toContain("&lt;a&gt;");
    expect(html).toContain("still code");
  });

  it("renders breaks and horizontal rules", () => {
    const html = render("line one\nline two\n\n---");
    expect(html).toContain("line one<br/>line two");
    expect(html).toContain("<hr");
  });

  it("handles deeply nested markers without crashing", () => {
    const html = render("**".repeat(40) + "deep" + "**".repeat(40));
    expect(html).toContain("deep");
  });
});
