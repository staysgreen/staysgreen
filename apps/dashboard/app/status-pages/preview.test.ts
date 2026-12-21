import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./sp-preview.css", () => ({}));

import SpPreview, { type PreviewMonitor } from "./preview";

function monitor(overrides: Partial<PreviewMonitor> = {}): PreviewMonitor {
  return {
    id: "m1",
    name: "API health",
    status: "up",
    uptime: "100% uptime (24h)",
    checks: [{ ok: true }, { ok: true }],
    ...overrides,
  };
}

describe("SpPreview", () => {
  it("renders display name/description overrides and group status labels", () => {
    const html = renderToStaticMarkup(
      createElement(SpPreview, {
        name: "Acme Status",
        logoSrc: null,
        accentColor: "",
        backgroundColor: "",
        monitors: [
          monitor({
            id: "m1",
            displayName: "Public API",
            description: "Customer REST API",
            groupId: "g1",
            status: "up",
          }),
          monitor({
            id: "m2",
            name: "Database",
            groupId: "g1",
            status: "down",
          }),
        ],
        groups: [{ id: "g1", name: "Core" }],
        device: "desktop",
      }),
    );
    expect(html).toContain("Public API");
    expect(html).toContain("Customer REST API");
    expect(html).toContain("Database");
    expect(html).not.toContain(">API health<");
    expect(html).toContain("partial outage");
    expect(html).toContain("sp-partial");
    expect(html).toContain("Some systems are experiencing issues");
  });

  it("falls back to the monitor name and hides blank descriptions", () => {
    const html = renderToStaticMarkup(
      createElement(SpPreview, {
        name: "Acme Status",
        logoSrc: null,
        accentColor: "",
        backgroundColor: "",
        monitors: [monitor({ displayName: "   ", description: "   " })],
        device: "mobile",
      }),
    );
    expect(html).toContain(">API health<");
    expect(html).not.toContain("sp-desc");
    expect(html).toContain("All systems operational");
  });
});
