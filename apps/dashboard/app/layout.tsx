import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { SiteHeader } from "@/components/site-header";
import { CommandPalette } from "@/components/command-palette";
import { Toaster } from "@/components/ui/sonner";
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

/**
 * Runs before hydration to apply the persisted theme (localStorage "theme":
 * "light" | "dark" | "system", default system) and set the OS-following
 * listener. Prevents the light→dark flash on first paint. Paired with
 * <ThemeToggle /> and suppressHydrationWarning on <html>.
 */
const themeInitScript = `(function(){try{
var root=document.documentElement;
var mql=window.matchMedia("(prefers-color-scheme: dark)");
function apply(){
  var t=localStorage.getItem("theme");
  var dark=t==="dark"||(t!=="light"&&mql.matches);
  root.classList.toggle("dark",dark);
}
apply();
mql.addEventListener("change",function(){if(!localStorage.getItem("theme")||localStorage.getItem("theme")==="system")apply();});
}catch(e){}})();`;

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
        {children}
        <CommandPalette authenticated={Boolean(token)} />
        <Toaster />
      </body>
    </html>
  );
}
