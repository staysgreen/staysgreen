"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Geist-style slim top nav: logo mark, product name, minimal text tabs. */
export function TopNav() {
  const pathname = usePathname();

  const links = [
    {
      href: "/",
      label: "Monitors",
      match: (p: string) => p === "/" || p.startsWith("/monitors"),
    },
    {
      href: "/status-pages",
      label: "Status pages",
      match: (p: string) => p.startsWith("/status-pages"),
    },
    {
      href: "/settings",
      label: "Settings",
      match: (p: string) => p.startsWith("/settings"),
    },
  ];

  return (
    <nav aria-label="Primary" className="hidden items-center gap-6 md:flex">
      {links.map((link) => {
        const active = link.match(pathname);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap text-[13px] transition-colors hover:text-foreground ${
              active
                ? "font-medium text-foreground"
                : "text-muted-foreground"
            }`}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
