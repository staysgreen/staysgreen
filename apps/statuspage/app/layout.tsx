import type { Metadata, Viewport } from "next";
import "@staysgreen/status-page-themes/themes.css";
import "./globals.css";
import "./status.css";

export const metadata: Metadata = {
  title: {
    default: "StaysGreen status pages",
    template: "%s · StaysGreen",
  },
  description: "Live service status, uptime history and incident updates.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="sp-skip-link" href="#main-content">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
