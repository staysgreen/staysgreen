export function ThemeFooter({
  feedUrl,
  atomUrl,
  badgeUrl,
  preview = false,
}: {
  feedUrl: string;
  atomUrl?: string;
  badgeUrl: string;
  preview?: boolean;
}) {
  const link = (href: string, label: string) => (
    <a
      className="spt-footer-link"
      href={preview ? "#" : href}
      {...(preview ? { tabIndex: -1, "aria-disabled": true } : {})}
    >
      {label}
    </a>
  );
  return (
    <footer className="spt-footer">
      <nav className="spt-footer-links" aria-label="Status page resources">
        {link(feedUrl, "RSS feed")}
        <span className="spt-footer-sep" aria-hidden="true">
          ·
        </span>
        {link(atomUrl ?? `${feedUrl.replace(/feed\.xml$/, "atom.xml")}`, "Atom feed")}
        <span className="spt-footer-sep" aria-hidden="true">
          ·
        </span>
        {link(badgeUrl, "Status badge")}
      </nav>
    </footer>
  );
}
