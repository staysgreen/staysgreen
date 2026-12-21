import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { themeInitScript, Toaster } from "@staysgreen/ui";
import { SiteHeader } from "@/components/site-header";
import { SystemHealthBanner } from "@/components/system-health-banner";
import { CommandPalette } from "@/components/command-palette";
import { getSessionToken } from "@/lib/session";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-sans",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

export const metadata: Metadata = {
  title: {
    default: "StaysGreen — Uptime monitoring",
    template: "%s · StaysGreen",
  },
  description: "Uptime monitoring and status pages",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const token = await getSessionToken();

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen bg-background text-foreground">
        <a
          href="#main-content"
          data-testid="skip-link"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:border focus:border-border focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md"
        >
          Skip to content
        </a>
        {token ? <SiteHeader /> : null}
        <main id="main-content" tabIndex={-1} className="outline-none">
          {token ? <SystemHealthBanner /> : null}
          {children}
        </main>
        <CommandPalette authenticated={Boolean(token)} />
        <Toaster />
      </body>
    </html>
  );
}
