import type { CSSProperties } from "react";
import { MarkdownLite } from "./markdown";
import { themeForBackground } from "./a11y";
import type { PublicPostmortem } from "./view";

function fmt(iso: string): string {
  return new Date(iso).toLocaleString();
}

/** Dedicated public postmortem content page (linked from incident entries). */
export function PostmortemArticle({
  postmortem,
  backHref,
}: {
  postmortem: PublicPostmortem;
  backHref: string;
}) {
  const accent = postmortem.accentColor?.trim();
  const background = postmortem.backgroundColor?.trim();
  const forcedTheme = themeForBackground(background);
  const style = {
    ...(accent ? ({ "--sp-accent": accent } as CSSProperties) : {}),
    ...(background ? ({ "--sp-bg": background } as CSSProperties) : {}),
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={`sp-container sp-postmortem-page${forcedTheme ? ` sp-theme-${forcedTheme}` : ""}`}
      style={style}
    >
      <header className="sp-header sp-postmortem-header">
        <a className="sp-back-link" href={backHref}>
          ← {postmortem.pageName}
        </a>
        {postmortem.logoUrl ? (
          <img src={postmortem.logoUrl} alt={postmortem.pageName} className="sp-logo" />
        ) : null}
        <h1 className="sp-title">{postmortem.pageName}</h1>
      </header>

      <article className="sp-postmortem-article">
        <div className="sp-row-top">
          <h2 className="sp-article-title">{postmortem.monitorName} postmortem</h2>
          <span className="sp-badge sp-ok">postmortem</span>
        </div>
        {postmortem.message ? (
          <p className="sp-incident-msg">{postmortem.message}</p>
        ) : null}
        <div className="sp-article-meta">
          <span>Started {fmt(postmortem.startedAt)}</span>
          <span>
            {postmortem.resolvedAt ? `Resolved ${fmt(postmortem.resolvedAt)}` : "Ongoing"}
          </span>
          <span>Published {fmt(postmortem.postmortemPublishedAt)}</span>
        </div>

        {postmortem.rootCause ? (
          <div className="sp-root-cause">
            <span className="sp-meta-label">Root cause</span>
            <p>{postmortem.rootCause}</p>
          </div>
        ) : null}

        <div className="sp-postmortem-body">
          <MarkdownLite source={postmortem.postmortem} />
        </div>

        <footer className="sp-postmortem-footer">
          <a className="sp-back-link" href={backHref}>
            ← Back to status page
          </a>
        </footer>
      </article>
    </main>
  );
}
