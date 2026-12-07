import "../status.css";
import "../skeleton.css";

/**
 * Instant loading state for the public status page while the SSR fetch
 * completes. Mirrors the real layout (title, banner, monitor rows with bars).
 */
export default function StatusPageLoading() {
  return (
    <main className="sp-container">
      <div className="sp-header">
        <div
          className="sp-skeleton"
          style={{ width: 180, height: 26, marginBottom: 16 }}
        />
        <div
          className="sp-skeleton"
          style={{ width: "100%", height: 46, borderRadius: 10 }}
        />
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="sp-row">
          <div className="sp-row-top">
            <div
              className="sp-skeleton"
              style={{ width: `${28 - i * 4}%`, height: 16 }}
            />
            <div
              className="sp-skeleton"
              style={{ width: 68, height: 18, borderRadius: 999 }}
            />
          </div>
          <div
            className="sp-skeleton sp-bars"
            style={{ display: "flex", gap: 2, marginTop: 10, height: 26 }}
          >
            {Array.from({ length: 30 }, (_, j) => (
              <div
                key={j}
                className="sp-skeleton"
                style={{ flex: 1, minWidth: 4, borderRadius: 2 }}
              />
            ))}
          </div>
        </div>
      ))}
    </main>
  );
}
