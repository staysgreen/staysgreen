import type { Metadata } from "next";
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
  title: "StaysGreen — Uptime monitoring",
  description: "Uptime monitoring and status pages",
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
        {token ? <SiteHeader /> : null}
        {token ? <SystemHealthBanner /> : null}
        {children}
        <CommandPalette authenticated={Boolean(token)} />
        <Toaster />
      </body>
    </html>
  );
}
