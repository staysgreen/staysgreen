/**
 * Minimal, safe Markdown renderer for public incident postmortems.
 *
 * No HTML is ever interpreted: React escapes every text node, raw tags in
 * the source render as literal text, and the only supported syntax is a
 * small subset — headings (#..###), paragraphs, unordered/ordered lists,
 * fenced code blocks, inline code, bold, italic, links and horizontal rules.
 * Links are restricted to http(s) and mailto URLs; anything else (including
 * javascript:, data: or relative tricks) renders as plain text.
 */
import type { ReactNode } from "react";

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const MAX_INLINE_DEPTH = 8;

/** Returns a safe href for links, or null when the URL scheme is disallowed. */
export function safeMarkdownHref(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  // Control characters, quotes, angle brackets and whitespace make URL
  // parsing ambiguous — reject outright rather than trying to repair.
  if (/[\u0000-\u0020\u007f"'<>]/.test(value)) return null;
  try {
    const url = new URL(value);
    return SAFE_PROTOCOLS.has(url.protocol) ? value : null;
  } catch {
    return null;
  }
}

function renderInline(text: string, keyPrefix: string, depth = 0): ReactNode[] {
  if (depth > MAX_INLINE_DEPTH) return [text];
  const nodes: ReactNode[] = [];
  let buffer = "";
  let index = 0;
  let key = 0;

  const flush = () => {
    if (buffer) {
      nodes.push(buffer);
      buffer = "";
    }
  };
  const push = (node: ReactNode) => {
    flush();
    nodes.push(node);
  };

  while (index < text.length) {
    const ch = text[index]!;

    // Inline code: `code` (content is literal text)
    if (ch === "`") {
      const end = text.indexOf("`", index + 1);
      if (end > index + 1) {
        push(
          <code key={`${keyPrefix}-c${key++}`} className="sp-md-code">
            {text.slice(index + 1, end)}
          </code>,
        );
        index = end + 1;
        continue;
      }
    }

    // Link: [label](url) — unsafe/unknown schemes fall back to literal text.
    if (ch === "[") {
      const match = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(text.slice(index));
      if (match) {
        const href = safeMarkdownHref(match[2]!);
        if (href) {
          push(
            <a
              key={`${keyPrefix}-a${key++}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="sp-md-link"
            >
              {renderInline(match[1]!, `${keyPrefix}-a${key}`, depth + 1)}
            </a>,
          );
          index += match[0].length;
          continue;
        }
      }
    }

    // Bold: **text** or __text__
    if ((text.startsWith("**", index) || text.startsWith("__", index)) && index + 2 < text.length) {
      const marker = text.slice(index, index + 2);
      const end = text.indexOf(marker, index + 2);
      if (end > index + 2) {
        push(
          <strong key={`${keyPrefix}-b${key++}`}>
            {renderInline(text.slice(index + 2, end), `${keyPrefix}-b${key}`, depth + 1)}
          </strong>,
        );
        index = end + 2;
        continue;
      }
    }

    // Italic: *text* / _text_ (underscore must not be intraword)
    const italicAllowed =
      ch === "*" ||
      (ch === "_" && (index === 0 || !/[A-Za-z0-9]/.test(text[index - 1]!)));
    if (italicAllowed) {
      const end = text.indexOf(ch, index + 1);
      if (end > index + 1) {
        const inner = text.slice(index + 1, end);
        if (inner.trim() !== "" && !inner.includes(ch)) {
          push(
            <em key={`${keyPrefix}-i${key++}`}>
              {renderInline(inner, `${keyPrefix}-i${key}`, depth + 1)}
            </em>,
          );
          index = end + 1;
          continue;
        }
      }
    }

    if (ch === "\n") {
      push(<br key={`${keyPrefix}-br${key++}`} />);
      index++;
      continue;
    }

    buffer += ch;
    index++;
  }
  flush();
  return nodes;
}

type Block =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; text: string }
  | { type: "rule" };

function isBlockStart(line: string): boolean {
  return (
    /^\s{0,3}#{1,3}\s+/.test(line) ||
    /^\s{0,3}```/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line) ||
    /^\s{0,3}(?:---+|\*\*\*+)\s*$/.test(line)
  );
}

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i++;
      continue;
    }

    const fence = /^\s{0,3}```/.exec(line);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s{0,3}```\s*$/.test(lines[i]!)) {
        code.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++; // closing fence
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }

    const heading = /^\s{0,3}(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({
        type: "heading",
        level: heading[1]!.length as 1 | 2 | 3,
        text: heading[2]!.trim(),
      });
      i++;
      continue;
    }

    if (/^\s{0,3}(?:---+|\*\*\*+)\s*$/.test(line)) {
      blocks.push({ type: "rule" });
      i++;
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\s*[-*+]\s+/, ""));
        i++;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\s*\d+[.)]\s+/, ""));
        i++;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && lines[i]!.trim() !== "" && !isBlockStart(lines[i]!)) {
      paragraph.push(lines[i]!);
      i++;
    }
    blocks.push({ type: "paragraph", text: paragraph.join("\n") });
  }
  return blocks;
}

function renderBlock(block: Block, index: number): ReactNode {
  if (block.type === "heading") {
    const children = renderInline(block.text, `b${index}`);
    if (block.level === 1) return <h3 key={index}>{children}</h3>;
    if (block.level === 2) return <h4 key={index}>{children}</h4>;
    return <h5 key={index}>{children}</h5>;
  }
  if (block.type === "paragraph") {
    return <p key={index}>{renderInline(block.text, `b${index}`)}</p>;
  }
  if (block.type === "code") {
    return (
      <pre key={index} className="sp-md-pre">
        <code>{block.text}</code>
      </pre>
    );
  }
  if (block.type === "rule") {
    return <hr key={index} className="sp-md-rule" />;
  }
  const items = block.items.map((item, itemIndex) => (
    <li key={itemIndex}>{renderInline(item, `b${index}-${itemIndex}`)}</li>
  ));
  return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
}

/** Renders postmortem Markdown safely (no raw HTML, no dangerouslySetInnerHTML). */
export function MarkdownLite({ source }: { source: string }) {
  return <div className="sp-markdown">{parseBlocks(source).map(renderBlock)}</div>;
}
