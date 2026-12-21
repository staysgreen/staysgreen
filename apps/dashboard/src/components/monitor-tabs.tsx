"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@staysgreen/ui";

const TABS = [
  {
    href: "/",
    label: "Monitors",
    match: (p: string) => p === "/" || p.startsWith("/monitors"),
  },
  {
    href: "/maintenance",
    label: "Maintenance",
    match: (p: string) => p.startsWith("/maintenance"),
  },
];

/** Underline tabs shared by the Monitors and Maintenance pages. */
export function MonitorTabs() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Monitor sections"
      data-testid="monitor-tabs"
      className="mb-6 flex items-center gap-5 border-b border-border"
    >
      {TABS.map((tab) => {
        const active = tab.match(pathname);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 pb-2 text-[13px] transition-colors",
              active
                ? "border-foreground font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
