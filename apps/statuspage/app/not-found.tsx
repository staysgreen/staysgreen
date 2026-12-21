import "./status.css";

/**
 * 404 screen for the statuspage app. Custom domains that are not DNS-verified
 * (and unknown /[slug] pages) land here instead of the primary-host placeholder.
 */
export default function NotFound() {
  return (
    <main id="main-content" tabIndex={-1} className="sp-container sp-not-found">
      <img src="/brand/wordmark.svg" alt="StaysGreen" className="sp-brand-logo" />
      <p className="sp-not-found-code">404</p>
      <h1 className="sp-title">Status page not found</h1>
      <p className="sp-muted">
        This status page does not exist, or its custom domain has not been verified yet. If you
        recently connected a custom domain, finish DNS verification in the dashboard and try again.
      </p>
    </main>
  );
}
